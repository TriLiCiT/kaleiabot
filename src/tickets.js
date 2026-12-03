// Support tickets: DMs to the bot become tickets, one private thread per person in the mod log
const path = require('path');
const { client } = require('./client');
const { getModLogChannel, logModAction } = require('./moderation');
const { DATA_DIR, readJsonFile, writeJsonFile } = require('./storage');
const { checkCooldown } = require('./utils');

// ====================================================
// 🎫 SUPPORT TICKETS (DMs → a thread in the mod log)
// ====================================================
// How it works:
// • Someone DMs the bot → Kaleia posts a ticket card in the mod log and opens a thread on it for that person.
// • Anything else they DM goes into the same thread until the ticket is closed.
// • Staff answer with /reply (or !reply) inside the thread. Plain messages in the thread are NOT sent to the
//   member, so staff can talk among themselves there.
// • /ticket close (staff) or !close (the member, in DMs) closes it. Their next DM opens a fresh ticket.
// Open tickets are saved to tickets.json, so they survive restarts.
const TICKETS_FILE = path.join(DATA_DIR, 'tickets.json');
const TICKET_COOLDOWN_MS = 60 * 1000;            // time between opening NEW tickets per person
const TICKET_FOLLOWUP_COOLDOWN_MS = 3 * 1000;    // time between follow-up messages in an open ticket
const TICKET_MAX_FILES = 5;                      // attachments copied into the ticket per message
const TICKET_MAX_FILE_BYTES = 8 * 1024 * 1024;   // bigger files are linked instead of copied
const TICKET_AUTO_ARCHIVE_MIN = 10080;           // a quiet ticket thread hides itself after 1 week (it reopens on the next message)

const ticketCooldowns = new Map();               // userId -> timestamp (new tickets)
const followupCooldowns = new Map();             // userId -> timestamp (follow-ups)
const openTickets = readJsonFile(TICKETS_FILE, {}); // userId -> { threadId, guildId, openedAt }
const saveTickets = () => writeJsonFile(TICKETS_FILE, openTickets);

// userId of the ticket that lives in this thread, or null
function ticketUserForThread(threadId) {
    return Object.keys(openTickets).find(userId => openTickets[userId].threadId === threadId) || null;
}

// The open ticket thread for a user, or null if they don't have one (or it was deleted)
async function getTicketThread(userId) {
    const ticket = openTickets[userId];
    if (!ticket) return null;
    const thread = await client.channels.fetch(ticket.threadId).catch(() => null);
    if (!thread?.isThread?.()) {
        delete openTickets[userId]; // thread is gone, so the ticket is too
        saveTickets();
        return null;
    }
    return thread;
}

// Attachment handling shared by new tickets and follow-ups.
// Small files are re-uploaded (Discord's DM attachment links expire) and every file is also listed as a link.
function attachmentParts(message) {
    const attachments = [...message.attachments.values()];
    const files = attachments
        .filter(a => a.size <= TICKET_MAX_FILE_BYTES)
        .slice(0, TICKET_MAX_FILES)
        .map(a => ({ attachment: a.url, name: a.name }));
    let field = null;
    if (attachments.length) {
        let links = attachments.map(a => `[${a.name}](${a.url})`).join('\n');
        if (links.length > 1024) links = `${links.slice(0, 1000)}\n…`;
        field = { name: `📎 Attachments (${attachments.length})`, value: links };
    }
    return { files, field };
}

// Sends with files, and if copying the files fails (too big, etc.) sends again with just the links
async function sendWithFiles(channel, payload, files) {
    try {
        return await channel.send({ ...payload, files, allowedMentions: { parse: [] } });
    } catch (err) {
        if (!files.length) throw err;
        console.error('Ticket file upload failed, sending without files:', err.message);
        return channel.send({ ...payload, allowedMentions: { parse: [] } });
    }
}

// A DM arrived: add it to the person's open ticket, or open a new one
async function forwardSupportTicket(message) {
    const userId = message.author.id;
    const { files, field } = attachmentParts(message);
    const text = (message.content || '*(no text, just attachments)*').slice(0, 4000);

    // Already have a ticket? Add this message to its thread.
    const existing = await getTicketThread(userId);
    if (existing) {
        const waitSecs = checkCooldown(followupCooldowns, userId, TICKET_FOLLOWUP_COOLDOWN_MS);
        if (waitSecs) return message.reply(`⏳ Slow down a little! Try again in ${waitSecs}s.`);
        try {
            await sendWithFiles(existing, {
                embeds: [{ color: 0xe74c3c, author: { name: message.author.tag, icon_url: message.author.displayAvatarURL({ size: 64 }) }, description: text, ...(field ? { fields: [field] } : {}), timestamp: new Date().toISOString() }]
            }, files);
        } catch (err) {
            console.error('Failed to add to support ticket:', err);
            return message.reply('❌ I couldn\'t pass that along. Please try again in a moment.');
        }
        return message.react('✅').catch(() => message.reply('✅ Added to your ticket.'));
    }

    // New ticket
    const targetGuild = client.guilds.cache.first(); // Uses the bot's primary server
    if (!targetGuild) return;

    const waitSecs = checkCooldown(ticketCooldowns, userId, TICKET_COOLDOWN_MS);
    if (waitSecs) {
        return message.reply(`⏳ You just closed a ticket. Please wait ${waitSecs}s before opening a new one.`);
    }

    const modLog = await getModLogChannel(targetGuild);
    if (!modLog) {
        ticketCooldowns.delete(userId);
        return message.reply('❌ Unable to process this request. Please contact TriLiCiT directly');
    }

    const ticketEmbed = {
        color: 0xe74c3c,
        title: `📩 Support ticket from ${message.author.tag}`,
        description: text,
        thumbnail: { url: message.author.displayAvatarURL({ size: 128 }) },
        fields: [
            { name: 'User ID', value: `\`${userId}\``, inline: true },
            { name: 'How to Reply', value: 'Open the thread below and use `/reply` (or `!reply <message>`). Plain messages in the thread stay between staff.', inline: true },
            ...(field ? [field] : [])
        ],
        timestamp: new Date().toISOString()
    };

    let card;
    try {
        card = await sendWithFiles(modLog, { embeds: [ticketEmbed] }, files);
    } catch (err) {
        console.error('Failed to post support ticket:', err);
        ticketCooldowns.delete(userId); // let them try again right away
        return message.reply('❌ Unable to process this request. Please contact TriLiCiT directly');
    }

    // Open a thread on the ticket card. If that fails (missing thread permissions), the card alone still works.
    try {
        const thread = await card.startThread({
            name: `🎫 ${message.author.username}`.slice(0, 100),
            autoArchiveDuration: TICKET_AUTO_ARCHIVE_MIN,
            reason: `Support ticket from ${message.author.tag}`
        });
        openTickets[userId] = { threadId: thread.id, guildId: targetGuild.id, openedAt: Date.now() };
        saveTickets();
        await thread.send({ content: `🎫 Ticket opened by <@${userId}>. Reply with \`/reply message:<text>\` here. \`/ticket close\` when it's done.`, allowedMentions: { parse: [] } }).catch(() => {});
    } catch (err) {
        console.error('Could not open a ticket thread (needs Create Public Threads in the mod log):', err.message);
    }

    return message.reply('✅ Your message has been forwarded to TriLiCiT. Anything else you send me goes into the same ticket. Send `!close` when you\'re all set.');
}

// Sends a staff reply to a ticket and logs it. Used by /reply and !reply. Returns { text } or { error }.
async function replyToTicket(staffUser, guild, targetUserId, replyText) {
    if (!/^\d{17,20}$/.test(targetUserId || '')) {
        return { error: '⚠️ That doesn\'t look like a user ID. Run this inside the ticket thread, or copy the ID from the **User ID** field on the ticket.' };
    }
    if (!replyText || !replyText.trim()) return { error: '⚠️ Your reply needs a message.' };
    replyText = replyText.trim().slice(0, 4000);

    const targetUser = await client.users.fetch(targetUserId).catch(() => null);
    if (!targetUser) return { error: '❌ I couldn\'t find a user with that ID.' };

    try {
        await targetUser.send({
            embeds: [{
                color: 0x2ecc71,
                title: '💬 Response from Server Staff',
                description: replyText,
                footer: { text: `Replied by ${staffUser.tag} from ${guild.name}` },
                timestamp: new Date().toISOString()
            }]
        });
    } catch (err) {
        return { error: '❌ Could not send DM to user. They may have closed their DMs.' };
    }

    // Log the reply in their ticket thread, or in the main mod log if they don't have one
    const thread = await getTicketThread(targetUserId);
    if (thread) {
        await thread.send({
            embeds: [{ color: 0x2ecc71, author: { name: `${staffUser.tag} replied`, icon_url: staffUser.displayAvatarURL({ size: 64 }) }, description: replyText, timestamp: new Date().toISOString() }],
            allowedMentions: { parse: [] }
        }).catch(err => console.error('Could not log reply in ticket thread:', err.message));
    } else {
        logModAction(guild, { action: '💬 Ticket reply sent', target: targetUser, moderator: staffUser, extra: replyText, color: 0x2ecc71 });
    }
    return { text: `✅ Response successfully sent to **${targetUser.tag}**.` };
}

// Closes someone's ticket. closedBy = the staff user, or null when the member closed it themselves.
async function closeTicket(userId, closedBy, reason) {
    if (!openTickets[userId]) return { error: '📭 There\'s no open ticket for that member.' };
    const thread = await getTicketThread(userId);
    delete openTickets[userId];
    saveTickets();
    ticketCooldowns.set(userId, Date.now()); // short cooldown before they can open another one

    const by = closedBy ? closedBy.tag : 'the member';
    const reasonText = reason ? `\n**Reason:** ${reason.slice(0, 400)}` : '';
    if (thread) {
        await thread.send({ content: `🔒 Ticket closed by **${by}**.${reasonText}`, allowedMentions: { parse: [] } }).catch(() => {});
        // Lock (staff only, needs Manage Threads) and archive. Locking is skipped quietly if not allowed.
        await thread.setLocked(true, `Ticket closed by ${by}`).catch(() => {});
        await thread.setArchived(true, `Ticket closed by ${by}`).catch(() => {});
    }

    if (closedBy) {
        const user = await client.users.fetch(userId).catch(() => null);
        await user?.send(`🔒 Your support ticket was closed by staff.${reasonText}\nSend me a new message any time to open another one.`).catch(() => {});
    }
    return { text: `🔒 Closed the ticket for <@${userId}>.` };
}

// Short list of open tickets for /ticket list
function openTicketsText(guildId) {
    const list = Object.entries(openTickets).filter(([, t]) => t.guildId === guildId);
    if (list.length === 0) return '📭 No open tickets right now.';
    const lines = list
        .sort((a, b) => a[1].openedAt - b[1].openedAt)
        .slice(0, 25)
        .map(([userId, t]) => `• <@${userId}>: <#${t.threadId}> (opened <t:${Math.floor(t.openedAt / 1000)}:R>)`);
    return `🎫 **Open tickets (${list.length})**\n${lines.join('\n')}`;
}

// If staff delete a ticket thread by hand, forget the ticket
client.on('threadDelete', (thread) => {
    const userId = ticketUserForThread(thread.id);
    if (userId) {
        delete openTickets[userId];
        saveTickets();
    }
});

module.exports = { closeTicket, forwardSupportTicket, openTicketsText, replyToTicket, ticketUserForThread };
