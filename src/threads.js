// Thread creation and management (/thread)
const fs = require('fs');
const path = require('path');
const { ChannelType, PermissionFlagsBits } = require('discord.js');
const { client } = require('./client');
const { DATA_DIR, writeJsonFile } = require('./storage');
const { EPHEMERAL, withTimeout } = require('./utils');

// ====================================================
// 🧵 THREADS
// ====================================================
// Kaleia joins every new thread she can see, so commands, @mentions, XP and /summarize work inside threads.
// Set to false if you'd rather add her to threads yourself (with /thread join).
const AUTO_JOIN_NEW_THREADS = true;

// Who asked Kaleia to create each thread (Kaleia is the real owner, so we remember the person to let them edit it).
// Saved on the Railway volume next to userData.json.
const THREADS_FILE = path.join(DATA_DIR, 'threads.json');
let threadCreators = {}; // threadId -> userId

try {
    if (fs.existsSync(THREADS_FILE)) threadCreators = JSON.parse(fs.readFileSync(THREADS_FILE, 'utf8'));
} catch (err) {
    console.error('Error loading threads.json:', err);
    threadCreators = {};
}

function saveThreadCreators() {
    writeJsonFile(THREADS_FILE, threadCreators); // temp file + swap, so a crash mid-save can't corrupt it
}

const THREAD_ARCHIVE_CHOICES = [
    { name: '1 hour', value: 60 },
    { name: '24 hours', value: 1440 },
    { name: '3 days', value: 4320 },
    { name: '1 week', value: 10080 }
];
const NOT_IN_THREAD = '🧵 Run this inside a thread, or pick one with the `thread` option.';

const botPermsIn = (channel) => channel.permissionsFor(channel.guild.members.me);

// Staff with Manage Threads, the thread's owner, or the person who asked Kaleia to create it
function canManageThread(member, thread) {
    if (thread.permissionsFor(member)?.has(PermissionFlagsBits.ManageThreads)) return true;
    return thread.ownerId === member.id || threadCreators[thread.id] === member.id;
}

// Kaleia can edit threads she owns, or any thread if she has Manage Threads
function botCanManageThread(thread) {
    return thread.ownerId === client.user.id || botPermsIn(thread)?.has(PermissionFlagsBits.ManageThreads);
}

// Checks whether `member` can create a thread from `channel`. Returns { error } or { parent }.
function threadCreateProblem(member, channel, { name, isPrivate = false }) {
    // Running the command inside a thread creates the new thread next to it
    const parent = channel?.isThread?.() ? channel.parent : channel;
    if (!parent || ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(parent.type)) {
        return { error: '🧵 I can only create threads in text or announcement channels.' };
    }
    if (isPrivate && parent.type !== ChannelType.GuildText) {
        return { error: '🔒 Private threads only work in regular text channels.' };
    }
    if (!name || !name.trim() || name.trim().length > 100) {
        return { error: '📝 Thread names need to be 1-100 characters.' };
    }

    const createPerm = isPrivate ? PermissionFlagsBits.CreatePrivateThreads : PermissionFlagsBits.CreatePublicThreads;
    if (!parent.permissionsFor(member)?.has([PermissionFlagsBits.ViewChannel, createPerm])) {
        return { error: `❌ If your reading this, you don't have permission to create ${isPrivate ? 'private ' : ''}threads in <#${parent.id}>. Please @TriLiCiT or @xAngeLiCiTx and they will give you permission or make the thread for you.` };
    }
    if (!botPermsIn(parent)?.has([PermissionFlagsBits.ViewChannel, createPerm, PermissionFlagsBits.SendMessagesInThreads])) {
        return { error: `❌ I need the **Create ${isPrivate ? 'Private' : 'Public'} Threads** and **Send Messages in Threads** permissions in <#${parent.id}>.` };
    }
    return { parent };
}

// Creates a thread on behalf of `member`. Returns { thread } or { error }.
async function createThreadFor(member, channel, { name, isPrivate = false, firstMessage = null, archiveAfter = 1440 }) {
    const check = threadCreateProblem(member, channel, { name, isPrivate });
    if (check.error) return check;
    const { parent } = check;
    const threadName = name.trim();

    let thread;
    try {
        let type = ChannelType.PublicThread;
        if (isPrivate) type = ChannelType.PrivateThread;
        else if (parent.type === ChannelType.GuildAnnouncement) type = ChannelType.AnnouncementThread;

        thread = await parent.threads.create({
            name: threadName,
            autoArchiveDuration: archiveAfter,
            type,
            reason: `Requested by ${member.user.tag}`
        });
    } catch (err) {
        console.error('Thread create error:', err);
        return { error: `⚠️ I couldn't create that thread in <#${parent.id}>. Check my permissions there.` };
    }

    threadCreators[thread.id] = member.id;
    saveThreadCreators();

    // Add the person who asked (required to see a private thread, and gets them notifications either way)
    await thread.members.add(member.id).catch(() => {});

    const opener = firstMessage
        ? `🧵 Started by ${member}:\n${firstMessage.slice(0, 1800)}`
        : `🧵 **${threadName}** started by ${member}.`;
    await thread.send({ content: opener, allowedMentions: { parse: [] } }).catch(() => {});

    console.log(`🧵 ${member.user.tag} created thread "${threadName}" (${thread.id}) in #${parent.name}`);
    return { thread };
}

// Returns the thread a /thread command targets (the `thread` option, or the thread it was run in)
async function resolveTargetThread(interaction) {
    const picked = interaction.options.getChannel('thread');
    const channel = picked ? await client.channels.fetch(picked.id).catch(() => null) : interaction.channel;
    return channel?.isThread?.() ? channel : null;
}

const threadSubcommands = {
    async create(interaction) {
        const name = interaction.options.getString('name', true);
        const isPrivate = interaction.options.getBoolean('private') ?? false;
        const firstMessage = interaction.options.getString('message');
        const archiveAfter = interaction.options.getInteger('archive_after') ?? 1440;

        const check = threadCreateProblem(interaction.member, interaction.channel, { name, isPrivate });
        if (check.error) return interaction.reply({ content: check.error, flags: EPHEMERAL });

        // Private threads are announced privately so the channel never sees their name
        await interaction.deferReply(isPrivate ? { flags: EPHEMERAL } : {});
        const result = await createThreadFor(interaction.member, interaction.channel, { name, isPrivate, firstMessage, archiveAfter });
        if (result.error) return interaction.editReply(result.error);
        return interaction.editReply({ content: `🧵 Created ${isPrivate ? 'private thread ' : ''}${result.thread}!`, allowedMentions: { parse: [] } });
    },

    async edit(interaction) {
        const thread = await resolveTargetThread(interaction);
        if (!thread) return interaction.reply({ content: NOT_IN_THREAD, flags: EPHEMERAL });

        const name = interaction.options.getString('name')?.trim() || null;
        const slowmode = interaction.options.getInteger('slowmode');
        const archiveAfter = interaction.options.getInteger('archive_after');
        if (!name && slowmode === null && archiveAfter === null) {
            return interaction.reply({ content: '✏️ Tell me what to change: `name`, `slowmode`, and/or `archive_after`.', flags: EPHEMERAL });
        }

        const member = interaction.member;
        const isMod = thread.permissionsFor(member)?.has(PermissionFlagsBits.ManageThreads);
        if ((name || archiveAfter !== null) && !canManageThread(member, thread)) {
            return interaction.reply({ content: "❌ Only the thread's creator or staff with **Manage Threads Permission** can edit it.", flags: EPHEMERAL });
        }
        if (slowmode !== null && !isMod) {
            return interaction.reply({ content: '❌ Changing slowmode needs the **Manage Threads Permission**.', flags: EPHEMERAL });
        }
        if (thread.locked && !isMod) {
            return interaction.reply({ content: '🔒 Thread is locked, contact @TriLiCiT or @xAngeLiCiTx to have it unlocked.', flags: EPHEMERAL });
        }
        if (!botCanManageThread(thread) || (slowmode !== null && !botPermsIn(thread)?.has(PermissionFlagsBits.ManageThreads))) {
            return interaction.reply({ content: `❌ I need the **Manage Threads Permission** to edit <#${thread.id}>.`, flags: EPHEMERAL });
        }

        const changes = {};
        const summary = [];
        if (name) {
            changes.name = name.slice(0, 100);
            summary.push(`name → **${changes.name}**`);
        }
        if (slowmode !== null) {
            changes.rateLimitPerUser = slowmode;
            summary.push(`slowmode → **${slowmode ? `${slowmode}s` : 'off'}**`);
        }
        if (archiveAfter !== null) {
            changes.autoArchiveDuration = archiveAfter;
            summary.push(`auto-archive → **${THREAD_ARCHIVE_CHOICES.find(c => c.value === archiveAfter)?.name || `${archiveAfter} min`}**`);
        }
        if (thread.archived) changes.archived = false; // archived threads have to be reopened to be edited

        await interaction.deferReply({ flags: EPHEMERAL });
        const result = await withTimeout(thread.edit({ ...changes, reason: `Edited by ${interaction.user.tag}` }), 8000);
        if (result === 'timeout') {
            return interaction.editReply('⏳ Discord only allows 2 thread renames every 10 minutes, so your change is queued and will apply automatically in a few minutes.');
        }
        if (result.err) {
            console.error('Thread edit error:', result.err);
            return interaction.editReply(`⚠️ I couldn't edit <#${thread.id}>. Check my permissions there.`);
        }
        return interaction.editReply({ content: `✏️ Updated <#${thread.id}>: ${summary.join(', ')}`, allowedMentions: { parse: [] } });
    },

    async archive(interaction) {
        const thread = await resolveTargetThread(interaction);
        if (!thread) return interaction.reply({ content: NOT_IN_THREAD, flags: EPHEMERAL });
        if (thread.archived) return interaction.reply({ content: '🗄️ That thread is already archived.', flags: EPHEMERAL });
        if (!canManageThread(interaction.member, thread)) {
            return interaction.reply({ content: "❌ Only the thread's creator or staff with **Manage Threads Permission** can archive it.", flags: EPHEMERAL });
        }
        if (!botCanManageThread(thread)) {
            return interaction.reply({ content: `❌ I need the **Manage Threads Permission** to archive <#${thread.id}>.`, flags: EPHEMERAL });
        }

        // Reply before archiving: once it's archived, the reply would reopen it
        const inThread = interaction.channelId === thread.id;
        await interaction.reply(inThread
            ? { content: `🗄️ Archived by ${interaction.user}.${thread.locked ? '' : ' Send a message here to reopen it.'}`, allowedMentions: { parse: [] } }
            : { content: `🗄️ Archived <#${thread.id}>.`, flags: EPHEMERAL });

        try {
            await thread.setArchived(true, `Archived by ${interaction.user.tag}`);
        } catch (err) {
            console.error('Thread archive error:', err);
            await interaction.followUp({ content: `⚠️ I couldn't archive <#${thread.id}>.`, flags: EPHEMERAL }).catch(() => {});
        }
    },

    async lock(interaction) {
        const thread = await resolveTargetThread(interaction);
        if (!thread) return interaction.reply({ content: NOT_IN_THREAD, flags: EPHEMERAL });
        if (!thread.permissionsFor(interaction.member)?.has(PermissionFlagsBits.ManageThreads)) {
            return interaction.reply({ content: '❌ Locking threads needs the **Manage Threads Permission**.', flags: EPHEMERAL });
        }
        if (thread.locked) return interaction.reply({ content: '🔒 That thread is already locked.', flags: EPHEMERAL });
        if (!botPermsIn(thread)?.has(PermissionFlagsBits.ManageThreads)) {
            return interaction.reply({ content: `❌ I need the **Manage Threads Permission** to lock <#${thread.id}>.`, flags: EPHEMERAL });
        }

        await interaction.deferReply(interaction.channelId === thread.id ? {} : { flags: EPHEMERAL });
        try {
            await thread.edit({ locked: true, ...(thread.archived ? { archived: false } : {}), reason: `Locked by ${interaction.user.tag}` });
        } catch (err) {
            console.error('Thread lock error:', err);
            return interaction.editReply(`⚠️ I couldn't lock <#${thread.id}>.`);
        }
        return interaction.editReply({ content: `🔒 <#${thread.id}> was locked by ${interaction.user}. Only staff can post or reopen it now.`, allowedMentions: { parse: [] } });
    },

    async unlock(interaction) {
        const thread = await resolveTargetThread(interaction);
        if (!thread) return interaction.reply({ content: NOT_IN_THREAD, flags: EPHEMERAL });
        if (!thread.permissionsFor(interaction.member)?.has(PermissionFlagsBits.ManageThreads)) {
            return interaction.reply({ content: '❌ Unlocking threads needs the **Manage Threads Permission**.', flags: EPHEMERAL });
        }
        if (!thread.locked) return interaction.reply({ content: "🔓 That thread isn't locked.", flags: EPHEMERAL });
        if (!botPermsIn(thread)?.has(PermissionFlagsBits.ManageThreads)) {
            return interaction.reply({ content: `❌ I need the **Manage Threads Permission** to unlock <#${thread.id}>.`, flags: EPHEMERAL });
        }

        await interaction.deferReply(interaction.channelId === thread.id ? {} : { flags: EPHEMERAL });
        try {
            await thread.edit({ locked: false, archived: false, reason: `Unlocked by ${interaction.user.tag}` });
        } catch (err) {
            console.error('Thread unlock error:', err);
            return interaction.editReply(`⚠️ I couldn't unlock <#${thread.id}>.`);
        }
        return interaction.editReply({ content: `🔓 <#${thread.id}> was unlocked by ${interaction.user}. Everyone can post again.`, allowedMentions: { parse: [] } });
    },

    async join(interaction) {
        const thread = await resolveTargetThread(interaction);
        if (!thread) return interaction.reply({ content: NOT_IN_THREAD, flags: EPHEMERAL });
        if (thread.joined) return interaction.reply({ content: `👋 I'm already in <#${thread.id}>.`, flags: EPHEMERAL });
        if (thread.archived) {
            return interaction.reply({ content: '🗄️ That thread is archived. Send a message in it to reopen it, then try again.', flags: EPHEMERAL });
        }
        if (!thread.joinable) {
            return interaction.reply({
                content: thread.type === ChannelType.PrivateThread
                    ? "🔒 I can't join private threads on my own. @mention me inside the thread to add me, or give me **Manage Threads Permission**."
                    : `❌ I can't join <#${thread.id}>. Check that I can view that channel.`,
                flags: EPHEMERAL
            });
        }

        try {
            await thread.join();
        } catch (err) {
            console.error('Thread join error:', err);
            return interaction.reply({ content: `⚠️ I couldn't join <#${thread.id}>.`, flags: EPHEMERAL });
        }
        return interaction.reply({ content: `👋 Joined <#${thread.id}>! Commands and @mentions work there now.`, flags: EPHEMERAL });
    },

    async leave(interaction) {
        const thread = await resolveTargetThread(interaction);
        if (!thread) return interaction.reply({ content: NOT_IN_THREAD, flags: EPHEMERAL });
        if (!canManageThread(interaction.member, thread)) {
            return interaction.reply({ content: "❌ Only the thread's creator or staff with **Manage Threads Permission** can make me leave.", flags: EPHEMERAL });
        }
        if (!thread.joined) return interaction.reply({ content: `👋 I'm not in <#${thread.id}>.`, flags: EPHEMERAL });

        try {
            await thread.leave();
        } catch (err) {
            console.error('Thread leave error:', err);
            return interaction.reply({ content: `⚠️ I couldn't leave <#${thread.id}>.`, flags: EPHEMERAL });
        }
        return interaction.reply({ content: `👋 Left <#${thread.id}>. Use \`/thread join\` if you want me back.`, flags: EPHEMERAL });
    },

    async add(interaction) {
        const thread = await resolveTargetThread(interaction);
        if (!thread) return interaction.reply({ content: NOT_IN_THREAD, flags: EPHEMERAL });
        const target = interaction.options.getMember('user');
        if (!target) return interaction.reply({ content: '⚠️ I could not find that member in this server.', flags: EPHEMERAL });
        if (!canManageThread(interaction.member, thread)) {
            return interaction.reply({ content: "❌ Only the thread's creator or staff with **Manage Threads Permission** can add people.", flags: EPHEMERAL });
        }
        if (thread.archived) {
            return interaction.reply({ content: '🗄️ That thread is archived. Send a message in it to reopen it, then try again.', flags: EPHEMERAL });
        }
        if (!thread.parent?.permissionsFor(target)?.has(PermissionFlagsBits.ViewChannel)) {
            return interaction.reply({ content: `❌ ${target} can't see <#${thread.parentId}>, so they can't be added to this thread.`, allowedMentions: { parse: [] }, flags: EPHEMERAL });
        }

        try {
            if (!thread.joined) {
                if (!thread.joinable) {
                    return interaction.reply({ content: "🔒 I'm not in that thread. @mention me inside it to add me first.", flags: EPHEMERAL });
                }
                await thread.join();
            }
            await thread.members.add(target.id);
        } catch (err) {
            console.error('Thread add error:', err);
            return interaction.reply({ content: `⚠️ I couldn't add ${target} to <#${thread.id}>.`, allowedMentions: { parse: [] }, flags: EPHEMERAL });
        }
        return interaction.reply({ content: `➕ Added ${target} to <#${thread.id}>.`, allowedMentions: { parse: [] }, flags: EPHEMERAL });
    }
};

// Auto-join new threads so Kaleia can respond inside them
client.on('threadCreate', async (thread, newlyCreated) => {
    if (!AUTO_JOIN_NEW_THREADS || !newlyCreated) return;
    if (thread.joined || !thread.joinable) return;
    try {
        await thread.join();
    } catch (err) {
        console.error(`Could not auto-join thread ${thread.id}:`, err.message);
    }
});

// Forget who created a thread once it's deleted
client.on('threadDelete', (thread) => {
    if (threadCreators[thread.id]) {
        delete threadCreators[thread.id];
        saveThreadCreators();
    }
});

module.exports = { THREAD_ARCHIVE_CHOICES, createThreadFor, threadSubcommands };
