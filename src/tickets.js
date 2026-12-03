// Support tickets: DMs to the bot become tickets, one private thread per person in the mod log
const path = require('path');
const { ButtonStyle, ComponentType } = require('discord.js');
const { client } = require('./client');
const { getModLogChannel, logModAction } = require('./moderation');
const { PING_STAFF_ON_NEW_TICKET, isStaff, staffPing } = require('./staff');
const { DATA_DIR, readJsonFile, writeJsonFile } = require('./storage');
const { EPHEMERAL, checkCooldown } = require('./utils');

// ====================================================
// 🎫 SUPPORT TICKETS (DMs → a thread in the mod log)
// ====================================================
// How it works:
// • Someone DMs the bot → Kaleia posts a ticket card in the mod log (pinging the staff roles from staff.js)
//   and opens a thread on it for that person. The card has Claim and Close buttons.
// • Anything else they DM goes into the same thread until the ticket is closed.
// • Staff answer with /reply (or !reply) inside the thread. Plain messages in the thread are NOT sent to the
//   member, so staff can talk among themselves there.
// • /ticket close, the Close button (staff), or !close (the member, in DMs) closes it. A transcript is saved in
//   the thread, and the member gets their own copy without the staff-only notes.
// • /ticket block stops someone from opening tickets.
// Open tickets and blocks are saved to tickets.json, so they survive restarts.
const TICKETS_FILE = path.join(DATA_DIR, 'tickets.json');
const TICKET_COOLDOWN_MS = 60 * 1000;            // time between opening NEW tickets per person
const TICKET_FOLLOWUP_COOLDOWN_MS = 3 * 1000;    // time between follow-up messages in an open ticket
const TICKET_MAX_FILES = 5;                      // attachments copied into the ticket per message
const TICKET_MAX_FILE_BYTES = 8 * 1024 * 1024;   // bigger files are linked instead of copied
const TICKET_AUTO_ARCHIVE_MIN = 10080;           // a quiet ticket thread hides itself after 1 week (it reopens on the next message)
const TICKET_DM_TRANSCRIPT = true;               // send the member a copy of the conversation when their ticket closes
const TRANSCRIPT_MAX_MESSAGES = 2000;            // how far back a transcript reads

// Footers mark which messages in a ticket thread went between staff and the member (used for transcripts)
const FOOTER_FROM_MEMBER = '💬 From the member';
const FOOTER_TO_MEMBER = '📤 Sent to the member';
const TICKET_BUTTON_PREFIX = 'ticket:';

const ticketCooldowns = new Map();               // userId -> timestamp (new tickets)
const followupCooldowns = new Map();             // userId -> timestamp (follow-ups)
const blockedNotice = new Map();                 // userId -> timestamp (so blocked people get one reply a minute, not one per DM)

// tickets.json: { open: { userId -> ticket }, blocked: { userId -> { by, reason, at } } }
// ticket = { threadId, guildId, openedAt, cardChannelId, cardMessageId, claimedBy }
const ticketData = (() => {
    const raw = readJsonFile(TICKETS_FILE, {});
    if (raw.open && raw.blocked) return raw;
    return { open: raw.open || (raw.blocked ? {} : raw), blocked: raw.blocked || {} }; // upgrade the older format (just the open tickets)
})();
const openTickets = ticketData.open;
const blockedUsers = ticketData.blocked;
const saveTickets = () => writeJsonFile(TICKETS_FILE, ticketData);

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
    const allowedMentions = payload.allowedMentions || { parse: [] };
    try {
        return await channel.send({ ...payload, files, allowedMentions });
    } catch (err) {
        if (!files.length) throw err;
        console.error('Ticket file upload failed, sending without files:', err.message);
        return channel.send({ ...payload, allowedMentions });
    }
}

// --- The ticket card (the message in the mod log the thread hangs off) ---
function cardButtons(userId, claimedByName = null) {
    return [{
        type: ComponentType.ActionRow,
        components: [
            claimedByName
                ? { type: ComponentType.Button, style: ButtonStyle.Success, custom_id: `${TICKET_BUTTON_PREFIX}claim:${userId}`, label: `Claimed by ${claimedByName}`.slice(0, 80), emoji: { name: '🙋' } }
                : { type: ComponentType.Button, style: ButtonStyle.Primary, custom_id: `${TICKET_BUTTON_PREFIX}claim:${userId}`, label: 'Claim', emoji: { name: '🙋' } },
            { type: ComponentType.Button, style: ButtonStyle.Danger, custom_id: `${TICKET_BUTTON_PREFIX}close:${userId}`, label: 'Close', emoji: { name: '🔒' } }
        ]
    }];
}

async function fetchCard(ticket) {
    if (!ticket?.cardChannelId || !ticket.cardMessageId) return null; // tickets opened before cards were tracked
    const channel = await client.channels.fetch(ticket.cardChannelId).catch(() => null);
    return channel?.messages?.fetch(ticket.cardMessageId).catch(() => null) || null;
}

// Rewrites the card: `change(embed)` edits a copy of its embed, and `components` replaces the buttons
async function updateCard(ticket, change, components) {
    const card = await fetchCard(ticket);
    if (!card) return;
    const embed = card.embeds[0]?.toJSON?.() || { ...card.embeds[0] };
    change(embed);
    await card.edit({ embeds: [embed], components }).catch(err => console.error('Could not update ticket card:', err.message));
}

// A DM arrived: add it to the person's open ticket, or open a new one
async function forwardSupportTicket(message) {
    const userId = message.author.id;

    if (blockedUsers[userId]) {
        if (!checkCooldown(blockedNotice, userId, 60 * 1000)) {
            return message.reply('🚫 You can\'t open support tickets right now. If you think this is a mistake, reach out to a staff member another way.');
        }
        return;
    }

    const { files, field } = attachmentParts(message);
    const text = (message.content || '*(no text, just attachments)*').slice(0, 4000);

    // Already have a ticket? Add this message to its thread.
    const existing = await getTicketThread(userId);
    if (existing) {
        const waitSecs = checkCooldown(followupCooldowns, userId, TICKET_FOLLOWUP_COOLDOWN_MS);
        if (waitSecs) return message.reply(`⏳ Slow down a little! Try again in ${waitSecs}s.`);
        try {
            await sendWithFiles(existing, {
                embeds: [{ color: 0xe74c3c, author: { name: message.author.tag, icon_url: message.author.displayAvatarURL({ size: 64 }) }, description: text, ...(field ? { fields: [field] } : {}), footer: { text: FOOTER_FROM_MEMBER }, timestamp: new Date().toISOString() }]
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
        footer: { text: FOOTER_FROM_MEMBER },
        timestamp: new Date().toISOString()
    };
    const ping = PING_STAFF_ON_NEW_TICKET ? staffPing(targetGuild) : { text: '', allowedMentions: { parse: [] } };

    let card;
    try {
        card = await sendWithFiles(modLog, {
            content: ping.text ? `${ping.text} New support ticket!` : undefined,
            embeds: [ticketEmbed],
            components: cardButtons(userId),
            allowedMentions: ping.allowedMentions
        }, files);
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
        openTickets[userId] = { threadId: thread.id, guildId: targetGuild.id, openedAt: Date.now(), cardChannelId: modLog.id, cardMessageId: card.id, claimedBy: null };
        saveTickets();
        await thread.send({ content: `🎫 Ticket opened by <@${userId}>. Reply with \`/reply message:<text>\` here, and \`/ticket close\` (or the 🔒 button) when it's done.`, allowedMentions: { parse: [] } }).catch(() => {});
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
            embeds: [{ color: 0x2ecc71, author: { name: `${staffUser.tag} replied`, icon_url: staffUser.displayAvatarURL({ size: 64 }) }, description: replyText, footer: { text: FOOTER_TO_MEMBER }, timestamp: new Date().toISOString() }],
            allowedMentions: { parse: [] }
        }).catch(err => console.error('Could not log reply in ticket thread:', err.message));
    } else {
        logModAction(guild, { action: '💬 Ticket reply sent', target: targetUser, moderator: staffUser, extra: replyText, color: 0x2ecc71 });
    }
    return { text: `✅ Response successfully sent to **${targetUser.tag}**.` };
}

// --- Transcripts ---
const stamp = (ts) => `${new Date(ts).toISOString().replace('T', ' ').slice(0, 16)} UTC`;

function attachmentLines(msg) {
    return [...(msg.attachments?.values?.() || [])].map(a => `    📎 ${a.name}: ${a.url}`);
}

// Reads the whole ticket. Returns { staffText, memberText }: staff get everything, the member only gets
// their own messages and staff replies (never the staff-only notes).
async function buildTranscripts(thread, userId, { closedBy, reason }) {
    const messages = [];
    const starter = await thread.fetchStarterMessage?.().catch(() => null);
    if (starter) messages.push(starter);

    let before;
    while (messages.length < TRANSCRIPT_MAX_MESSAGES) {
        const batch = await thread.messages.fetch({ limit: 100, ...(before ? { before } : {}) }).catch(() => null);
        if (!batch || batch.size === 0) break;
        messages.push(...batch.values());
        before = batch.last().id;
        if (batch.size < 100) break;
    }
    messages.sort((a, b) => a.createdTimestamp - b.createdTimestamp);

    const user = await client.users.fetch(userId).catch(() => null);
    const ticket = openTickets[userId];
    const header = [
        `Support ticket: ${user?.tag || userId} (${userId})`,
        ticket?.openedAt ? `Opened: ${stamp(ticket.openedAt)}` : null,
        `Closed: ${stamp(Date.now())} by ${closedBy ? closedBy.tag : 'the member'}`,
        reason ? `Reason: ${reason}` : null,
        ''
    ].filter(l => l !== null);

    const staffLines = [...header];
    const memberLines = [...header];
    for (const m of messages) {
        const embed = m.embeds?.[0];
        const footer = embed?.footer?.text;
        const when = stamp(m.createdTimestamp);
        if (m.author?.id === client.user.id && footer === FOOTER_FROM_MEMBER) {
            const files = (embed.fields || []).filter(f => f.name.startsWith('📎')).map(f => `    ${f.value.replace(/\n/g, '\n    ')}`);
            const line = [`[${when}] ${user?.tag || 'Member'}: ${embed.description || ''}`, ...files, ...attachmentLines(m)].join('\n');
            staffLines.push(line);
            memberLines.push(line);
        } else if (m.author?.id === client.user.id && footer === FOOTER_TO_MEMBER) {
            const name = (embed.author?.name || 'Staff').replace(/ replied$/, '');
            const line = `[${when}] ${name} (staff): ${embed.description || ''}`;
            staffLines.push(line);
            memberLines.push(line);
        } else if (m.author?.id === client.user.id) {
            const textOut = m.content || embed?.description || embed?.title || '';
            if (textOut) staffLines.push(`[${when}] Kaleia: ${textOut}`);
        } else {
            staffLines.push([`[${when}] ${m.author?.tag || 'Unknown'} (staff note): ${m.content || ''}`, ...attachmentLines(m)].join('\n'));
        }
    }
    return { staffText: staffLines.join('\n'), memberText: memberLines.join('\n') };
}

// Closes someone's ticket. closedBy = the staff user, or null when the member closed it themselves.
// Returns { text, memberFile } or { error }. memberFile is the member's transcript, for the caller to send when the member closed it.
async function closeTicket(userId, closedBy, reason) {
    const ticket = openTickets[userId];
    if (!ticket) return { error: '📭 There\'s no open ticket for that member.' };
    const thread = await getTicketThread(userId);
    reason = reason ? reason.slice(0, 400) : null;

    const by = closedBy ? closedBy.tag : 'the member';
    const fileName = `ticket-${userId}-${new Date().toISOString().slice(0, 10)}.txt`;
    let memberFile = null;
    if (thread) {
        // A transcript problem must never stop the ticket from closing
        let transcripts = null;
        try {
            transcripts = await buildTranscripts(thread, userId, { closedBy, reason });
            memberFile = { attachment: Buffer.from(transcripts.memberText, 'utf8'), name: fileName };
        } catch (err) {
            console.error('Could not build ticket transcript:', err.message);
        }
        await thread.send({
            content: `🔒 Ticket closed by **${by}**.${reason ? `\n**Reason:** ${reason}` : ''}${transcripts ? '\n📄 Full transcript attached.' : ''}`,
            files: transcripts ? [{ attachment: Buffer.from(transcripts.staffText, 'utf8'), name: fileName }] : [],
            allowedMentions: { parse: [] }
        }).catch(err => console.error('Could not post ticket close message:', err.message));
    }

    delete openTickets[userId];
    saveTickets();
    ticketCooldowns.set(userId, Date.now()); // short cooldown before they can open another one

    await updateCard(ticket, (embed) => {
        embed.color = 0x95a5a6;
        embed.title = `🔒 ${(embed.title || 'Support ticket').replace(/^📩 /, '')} (closed)`.slice(0, 256);
        embed.fields = [...(embed.fields || []).filter(f => f.name !== 'How to Reply'), { name: 'Closed by', value: `${by}${reason ? `: ${reason}` : ''}`.slice(0, 1024) }];
    }, []);

    if (thread) {
        // Lock (needs Manage Threads) and archive. Locking is skipped quietly if not allowed.
        await thread.setLocked(true, `Ticket closed by ${by}`).catch(() => {});
        await thread.setArchived(true, `Ticket closed by ${by}`).catch(() => {});
    }

    if (closedBy) {
        const user = await client.users.fetch(userId).catch(() => null);
        await user?.send({
            content: `🔒 Your support ticket was closed by staff.${reason ? `\n**Reason:** ${reason}` : ''}\nSend me a new message any time to open another one.${memberFile && TICKET_DM_TRANSCRIPT ? '\n📄 Here\'s a copy of our conversation.' : ''}`,
            files: memberFile && TICKET_DM_TRANSCRIPT ? [memberFile] : []
        }).catch(() => {});
    }
    return { text: `🔒 Closed the ticket for <@${userId}>.`, memberFile: TICKET_DM_TRANSCRIPT ? memberFile : null };
}

// --- Blocking ---
async function blockFromTickets(userId, staffUser, reason) {
    if (blockedUsers[userId]) return { error: '🚫 That member is already blocked from tickets.' };
    reason = (reason || '').trim().slice(0, 400) || null;
    blockedUsers[userId] = { by: staffUser.id, reason, at: Date.now() };
    saveTickets();
    let closed = '';
    if (openTickets[userId]) {
        await closeTicket(userId, staffUser, 'Blocked from support tickets');
        closed = ' Their open ticket was closed.';
    }
    const guild = client.guilds.cache.first();
    const user = await client.users.fetch(userId).catch(() => null);
    if (guild && user) logModAction(guild, { action: '🚫 Blocked from tickets', target: user, moderator: staffUser, reason, color: 0xc0392b });
    return { text: `🚫 <@${userId}> can't open support tickets anymore.${closed}` };
}

function unblockFromTickets(userId, staffUser) {
    if (!blockedUsers[userId]) return { error: '✅ That member isn\'t blocked from tickets.' };
    delete blockedUsers[userId];
    saveTickets();
    const guild = client.guilds.cache.first();
    client.users.fetch(userId).then(user => {
        if (guild) logModAction(guild, { action: '✅ Unblocked from tickets', target: user, moderator: staffUser, color: 0x2ecc71 });
    }).catch(() => {});
    return { text: `✅ <@${userId}> can open support tickets again.` };
}

// Short list of open tickets (and blocks) for /ticket list
function openTicketsText(guildId) {
    const list = Object.entries(openTickets).filter(([, t]) => t.guildId === guildId);
    const blocked = Object.keys(blockedUsers);
    const blockedLine = blocked.length ? `\n🚫 **Blocked (${blocked.length}):** ${blocked.slice(0, 20).map(id => `<@${id}>`).join(', ')}` : '';
    if (list.length === 0) return `📭 No open tickets right now.${blockedLine}`;
    const lines = list
        .sort((a, b) => a[1].openedAt - b[1].openedAt)
        .slice(0, 25)
        .map(([userId, t]) => `• <@${userId}>: <#${t.threadId}> (opened <t:${Math.floor(t.openedAt / 1000)}:R>)${t.claimedBy ? ` · 🙋 <@${t.claimedBy}>` : ' · unclaimed'}`);
    return `🎫 **Open tickets (${list.length})**\n${lines.join('\n')}${blockedLine}`;
}

// --- Card buttons (Claim / Close) ---
async function handleTicketButton(interaction) {
    const [, action, userId] = interaction.customId.split(':');
    if (!isStaff(interaction.member)) {
        return interaction.reply({ content: '❌ Only staff can use ticket buttons.', flags: EPHEMERAL });
    }
    const ticket = openTickets[userId];
    if (!ticket) return interaction.reply({ content: '📭 This ticket is already closed.', flags: EPHEMERAL });

    if (action === 'claim') {
        const thread = await getTicketThread(userId);
        if (ticket.claimedBy && ticket.claimedBy !== interaction.user.id) {
            return interaction.reply({ content: `🙋 <@${ticket.claimedBy}> already claimed this ticket.`, allowedMentions: { parse: [] }, flags: EPHEMERAL });
        }
        const unclaiming = ticket.claimedBy === interaction.user.id;
        ticket.claimedBy = unclaiming ? null : interaction.user.id;
        saveTickets();
        await interaction.update({ components: cardButtons(userId, unclaiming ? null : interaction.member?.displayName || interaction.user.username) });
        await thread?.send({ content: unclaiming ? `↩️ ${interaction.user} unclaimed this ticket.` : `🙋 ${interaction.user} claimed this ticket.`, allowedMentions: { parse: [] } }).catch(() => {});
        return;
    }

    if (action === 'close') {
        await interaction.reply({ content: '🔒 Closing ticket…', flags: EPHEMERAL });
        const result = await closeTicket(userId, interaction.user, null);
        return interaction.editReply({ content: result.error || result.text, allowedMentions: { parse: [] } }).catch(() => {});
    }
}

// If staff delete a ticket thread by hand, forget the ticket
client.on('threadDelete', (thread) => {
    const userId = ticketUserForThread(thread.id);
    if (userId) {
        delete openTickets[userId];
        saveTickets();
    }
});

module.exports = { TICKET_BUTTON_PREFIX, blockFromTickets, closeTicket, forwardSupportTicket, handleTicketButton, openTicketsText, replyToTicket, ticketUserForThread, unblockFromTickets };
