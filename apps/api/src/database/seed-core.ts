import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { prisma } from './prisma';
import { config } from '../config';

async function upsertPreservingIdentity(
  legacyUsernames: string[],
  profile: {
    username: string;
    email: string;
    displayName: string;
    passwordHash: string;
    avatar: string;
    status: string;
    customStatus: string;
    bannerColor: string;
    bio: string;
  }
) {
  const existingTarget = await prisma.user.findUnique({ where: { username: profile.username } });
  if (existingTarget) {
    return prisma.user.update({
      where: { id: existingTarget.id },
      data: {
        email: profile.email,
        displayName: profile.displayName,
        avatar: profile.avatar,
        status: profile.status,
        customStatus: profile.customStatus,
        bannerColor: profile.bannerColor,
        bio: profile.bio,
      },
    });
  }

  for (const legacy of legacyUsernames) {
    const legacyUser = await prisma.user.findUnique({ where: { username: legacy } });
    if (legacyUser) {
      return prisma.user.update({
        where: { id: legacyUser.id },
        data: profile,
      });
    }
  }

  return prisma.user.create({ data: profile });
}

export async function seedCoreData(): Promise<void> {
  console.log('🌱 Starting idempotent database seed...');

  const demoPasswordHash = await bcrypt.hash('demo1234', 10);

  // 1. Seed Core Users (Sneha Ali unchanged as sole student developer; Pakistani peer accounts)
  const sneha = await prisma.user.upsert({
    where: { username: 'sneha' },
    update: {
      displayName: 'Sneha Ali',
      bio: 'Sole student developer & full-stack architect.',
      customStatus: 'Building Discord Clone ✨',
      bannerColor: '#5865f2',
      status: 'online',
    },
    create: {
      username: 'sneha',
      email: 'sneha@demo.local',
      displayName: 'Sneha Ali',
      passwordHash: demoPasswordHash,
      avatar: 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=150',
      status: 'online',
      customStatus: 'Building Discord Clone ✨',
      bannerColor: '#5865f2',
      bio: 'Sole student developer & full-stack architect.',
    },
  });

  const hamza = await upsertPreservingIdentity(['jordan', 'suleman'], {
    username: 'hamza',
    email: 'hamza@demo.local',
    displayName: 'Hamza Ahmed',
    passwordHash: demoPasswordHash,
    avatar: 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150',
    status: 'online',
    customStatus: 'FYP submission week',
    bannerColor: '#23a559',
    bio: 'Final-year CS student, backend & DBMS nerd. Chai runs in my veins.',
  });

  const fatima = await upsertPreservingIdentity(['alex'], {
    username: 'fatima',
    email: 'fatima@demo.local',
    displayName: 'Fatima Zahra',
    passwordHash: demoPasswordHash,
    avatar: 'https://images.unsplash.com/photo-1544005313-94ddf0286df2?w=150',
    status: 'online',
    customStatus: 'Coffee and debugging',
    bannerColor: '#eb459e',
    bio: 'SE senior, React & TypeScript enthusiast. Always refactoring at 2 AM.',
  });

  console.log(`✓ Seeded core users: ${sneha.username}, ${hamza.username}, ${fatima.username}`);

  // 2. Establish Friendships
  await prisma.friendship.upsert({
    where: { userId_friendId: { userId: sneha.id, friendId: hamza.id } },
    update: {},
    create: { userId: sneha.id, friendId: hamza.id, status: 'ACCEPTED' },
  });

  await prisma.friendship.upsert({
    where: { userId_friendId: { userId: sneha.id, friendId: fatima.id } },
    update: {},
    create: { userId: sneha.id, friendId: fatima.id, status: 'ACCEPTED' },
  });

  // 3. Seed Server: TUF Study Hub
  let tufServer = await prisma.server.findFirst({
    where: { name: 'TUF Study Hub' },
  });

  if (!tufServer) {
    const legacyServer = await prisma.server.findFirst({ where: { name: 'NUST Study Hub' } });
    if (legacyServer) {
      tufServer = await prisma.server.update({
        where: { id: legacyServer.id },
        data: { name: 'TUF Study Hub', ownerId: sneha.id },
      });
    } else {
      tufServer = await prisma.server.create({
        data: {
          name: 'TUF Study Hub',
          description: 'Collaborative academic study group for computer science & software engineering.',
          icon: 'https://images.unsplash.com/photo-1523240795612-9a054b0db644?w=150',
          ownerId: sneha.id,
          members: {
            create: [
              { userId: sneha.id, role: 'OWNER' },
              { userId: hamza.id, role: 'MODERATOR' },
              { userId: fatima.id, role: 'MEMBER' },
            ],
          },
          categories: {
            create: [
              { name: 'INFORMATION', position: 0 },
              { name: 'GENERAL', position: 1 },
              { name: 'ACADEMICS', position: 2 },
              { name: 'FOCUS ROOMS', position: 3 },
              { name: 'VOICE CHANNELS', position: 4 },
            ],
          },
        },
        include: { categories: true },
      });
    }
  } else {
    await prisma.server.update({
      where: { id: tufServer.id },
      data: { ownerId: sneha.id },
    });
  }

  await prisma.serverMember.upsert({
    where: { serverId_userId: { serverId: tufServer.id, userId: sneha.id } },
    update: { role: 'OWNER' },
    create: { serverId: tufServer.id, userId: sneha.id, role: 'OWNER' },
  });
  await prisma.serverMember.upsert({
    where: { serverId_userId: { serverId: tufServer.id, userId: hamza.id } },
    update: { role: 'MODERATOR' },
    create: { serverId: tufServer.id, userId: hamza.id, role: 'MODERATOR' },
  });
  await prisma.serverMember.upsert({
    where: { serverId_userId: { serverId: tufServer.id, userId: fatima.id } },
    update: {},
    create: { serverId: tufServer.id, userId: fatima.id, role: 'MEMBER' },
  });

  const categories = await prisma.channelCategory.findMany({
    where: { serverId: tufServer.id },
  });
  const catMap = Object.fromEntries(categories.map(c => [c.name, c.id]));

  const channelDefinitions = [
    { name: 'welcome', type: 'TEXT', topic: 'Welcome to TUF Study Hub! Please review our rules.', categoryId: catMap['INFORMATION'], position: 0 },
    { name: 'announcements', type: 'TEXT', topic: 'Important course announcements and deadlines.', categoryId: catMap['INFORMATION'], position: 1 },
    { name: 'rules', type: 'TEXT', topic: 'Community standards and code of conduct.', categoryId: catMap['INFORMATION'], position: 2 },
    { name: 'general', type: 'TEXT', topic: 'General discussion for campus updates & tech banter.', categoryId: catMap['GENERAL'], position: 0 },
    { name: 'introductions', type: 'TEXT', topic: 'Say hello and tell us what you are working on!', categoryId: catMap['GENERAL'], position: 1 },
    { name: 'resources', type: 'TEXT', topic: 'Curated links, cheat sheets, papers, and books.', categoryId: catMap['GENERAL'], position: 2 },
    { name: 'assignments', type: 'TEXT', topic: 'Homework questions and peer troubleshooting.', categoryId: catMap['ACADEMICS'], position: 0 },
    { name: 'exam-preparation', type: 'TEXT', topic: 'Past paper discussions and study cram notes.', categoryId: catMap['ACADEMICS'], position: 1 },
    { name: 'group-projects', type: 'TEXT', topic: 'Team coordination and project deliverables.', categoryId: catMap['ACADEMICS'], position: 2 },
    { name: 'General Voice', type: 'VOICE', topic: 'Open voice lounge for group chat.', categoryId: catMap['VOICE CHANNELS'], position: 0 },
    { name: 'Study Lounge', type: 'VOICE', topic: 'Quiet study background room.', categoryId: catMap['VOICE CHANNELS'], position: 1 },
  ];

  for (const ch of channelDefinitions) {
    const existing = await prisma.channel.findFirst({
      where: { serverId: tufServer.id, name: ch.name },
    });
    if (!existing) {
      await prisma.channel.create({
        data: {
          serverId: tufServer.id,
          name: ch.name,
          type: ch.type,
          topic: ch.topic,
          categoryId: ch.categoryId,
          position: ch.position,
        },
      });
    }
  }

  // 4. Seed Second Server: Developer Community
  let devServer = await prisma.server.findFirst({
    where: { name: 'Developer Community' },
  });

  if (!devServer) {
    devServer = await prisma.server.create({
      data: {
        name: 'Developer Community',
        description: 'Full-stack engineering, open source discussions, and architecture reviews.',
        icon: 'https://images.unsplash.com/photo-1555066931-4365d14bab8c?w=150',
        ownerId: sneha.id,
        members: {
          create: [
            { userId: sneha.id, role: 'OWNER' },
            { userId: hamza.id, role: 'ADMIN' },
            { userId: fatima.id, role: 'MEMBER' },
          ],
        },
        categories: {
          create: [
            { name: 'WELCOME', position: 0 },
            { name: 'CODE TALK', position: 1 },
            { name: 'VOICE', position: 2 },
          ],
        },
      },
      include: { categories: true },
    });

    const devCats = await prisma.channelCategory.findMany({ where: { serverId: devServer.id } });
    const devCatMap = Object.fromEntries(devCats.map(c => [c.name, c.id]));

    await prisma.channel.createMany({
      data: [
        { serverId: devServer.id, categoryId: devCatMap['WELCOME'], name: 'rules', type: 'TEXT', topic: 'Developer Community guidelines & code standards.', position: 0 },
        { serverId: devServer.id, categoryId: devCatMap['CODE TALK'], name: 'typescript', type: 'TEXT', topic: 'TypeScript tips, strict typing, and Zod schemas.', position: 0 },
        { serverId: devServer.id, categoryId: devCatMap['CODE TALK'], name: 'react', type: 'TEXT', topic: 'React 19, hooks, Zustand, and Tailwind CSS.', position: 1 },
        { serverId: devServer.id, categoryId: devCatMap['CODE TALK'], name: 'node-backend', type: 'TEXT', topic: 'Express, Prisma 7, PostgreSQL, and Socket.IO.', position: 2 },
        { serverId: devServer.id, categoryId: devCatMap['VOICE'], name: 'Dev Standup', type: 'VOICE', topic: 'Daily code sync and pair debugging room.', position: 0 },
      ],
    });
  } else {
    const existingDevVoice = await prisma.channel.findFirst({
      where: { serverId: devServer.id, type: 'VOICE' },
    });
    if (!existingDevVoice) {
      const voiceCat = await prisma.channelCategory.create({
        data: { serverId: devServer.id, name: 'VOICE', position: 2 },
      });
      await prisma.channel.create({
        data: {
          serverId: devServer.id,
          categoryId: voiceCat.id,
          name: 'Dev Standup',
          type: 'VOICE',
          topic: 'Daily code sync and pair debugging room.',
          position: 0,
        },
      });
    }
  }

  // 5. Seed Messages in #general of TUF Study Hub if empty
  const generalChannel = await prisma.channel.findFirst({
    where: { serverId: tufServer.id, name: 'general' },
  });

  if (generalChannel) {
    await prisma.message.updateMany({
      where: {
        channelId: generalChannel.id,
        content: { contains: 'NUST Study Hub' },
      },
      data: {
        content: 'Hey everyone! Welcome to the TUF Study Hub server. We have finalized our architecture sprint!',
      },
    });

    const existingMessages = await prisma.message.count({
      where: { channelId: generalChannel.id },
    });

    if (existingMessages === 0) {
      const msg1 = await prisma.message.create({
        data: {
          channelId: generalChannel.id,
          senderId: sneha.id,
          content: 'Salam everyone! Welcome to TUF Study Hub. The full-stack Discord clone workspace is live!',
          createdAt: new Date(Date.now() - 3600000 * 4),
        },
      });

      const msg2 = await prisma.message.create({
        data: {
          channelId: generalChannel.id,
          senderId: hamza.id,
          content: 'Walaikum Assalam Sneha! The Discord UI shell looks super clean with React 19 and Tailwind v4.',
          replyToId: msg1.id,
          createdAt: new Date(Date.now() - 3600000 * 3),
        },
      });

      await prisma.message.create({
        data: {
          channelId: generalChannel.id,
          senderId: fatima.id,
          content: 'Verified the PostgreSQL models and Prisma adapter configuration. All constraints and endpoints are live.',
          createdAt: new Date(Date.now() - 3600000 * 2),
        },
      });

      await prisma.messageReaction.createMany({
        data: [
          { messageId: msg2.id, userId: hamza.id, emoji: '🔥' },
          { messageId: msg2.id, userId: fatima.id, emoji: '🚀' },
        ],
        skipDuplicates: true,
      });
    }
  }

  // 6. Seed Focus Rooms
  const existingExamFocus = await prisma.focusRoom.findFirst({
    where: { serverId: tufServer.id, name: 'Exam Focus' },
  });

  if (!existingExamFocus) {
    await prisma.focusRoom.create({
      data: {
        serverId: tufServer.id,
        name: 'Exam Focus',
        description: 'Intense 25-minute Pomodoro study session for final exams.',
        hostId: sneha.id,
        phase: 'FOCUS',
        durationSeconds: 1500,
        remainingSeconds: 1200,
        isPaused: false,
        startedAt: new Date(),
        endsAt: new Date(Date.now() + 1200 * 1000),
        completedSessionsCount: 2,
        participants: {
          create: [{ userId: sneha.id }, { userId: hamza.id }],
        },
      },
    });

    await prisma.focusRoom.create({
      data: {
        serverId: tufServer.id,
        name: 'Deep Work',
        description: 'Silent coding and architecture review session.',
        hostId: sneha.id,
        phase: 'IDLE',
        durationSeconds: 1500,
        remainingSeconds: 1500,
        isPaused: false,
        completedSessionsCount: 0,
        participants: {
          create: [{ userId: sneha.id }],
        },
      },
    });
  } else if (existingExamFocus.endsAt && existingExamFocus.endsAt < new Date()) {
    await prisma.focusRoom.update({
      where: { id: existingExamFocus.id },
      data: {
        phase: 'FOCUS',
        remainingSeconds: 1200,
        isPaused: false,
        startedAt: new Date(),
        endsAt: new Date(Date.now() + 1200 * 1000),
      },
    });
  }

  const devFocusRoom = await prisma.focusRoom.findFirst({
    where: { serverId: devServer.id },
  });
  if (!devFocusRoom) {
    await prisma.focusRoom.create({
      data: {
        serverId: devServer.id,
        name: 'Sprint Coding',
        description: 'Synchronized 25-minute coding sprint & debugging block.',
        hostId: sneha.id,
        phase: 'IDLE',
        durationSeconds: 1500,
        remainingSeconds: 1500,
        isPaused: false,
        participants: {
          create: [{ userId: sneha.id }],
        },
      },
    });
  }

  // 7. Seed Anonymous Poll in #general
  if (generalChannel) {
    const existingPoll = await prisma.poll.findFirst({
      where: { channelId: generalChannel.id },
    });

    if (!existingPoll) {
      const pollMessage = await prisma.message.create({
        data: {
          channelId: generalChannel.id,
          senderId: sneha.id,
          content: '📊 Poll: Which productivity feature should we demonstrate first for the university evaluation?',
          createdAt: new Date(Date.now() - 1800000),
        },
      });

      const poll = await prisma.poll.create({
        data: {
          channelId: generalChannel.id,
          messageId: pollMessage.id,
          creatorId: sneha.id,
          question: 'Which productivity feature should we demonstrate first for the university evaluation?',
          expiresAt: new Date(Date.now() + 86400000 * 3),
          options: {
            create: [
              { text: 'Collaborative Focus Rooms (Pomodoro)' },
              { text: 'AI Chat Assistant Summary' },
              { text: 'Instant Message Translation' },
              { text: 'Anonymous Polls & Suggestions' },
            ],
          },
        },
        include: { options: true },
      });

      const secret = config.sessionSecret;
      const hash1 = crypto.createHmac('sha256', secret).update(`${poll.id}:${hamza.id}`).digest('hex');
      const hash2 = crypto.createHmac('sha256', secret).update(`${poll.id}:${fatima.id}`).digest('hex');

      await prisma.pollVote.createMany({
        data: [
          { pollId: poll.id, optionId: poll.options[0].id, voterHash: hash1 },
          { pollId: poll.id, optionId: poll.options[1].id, voterHash: hash2 },
        ],
        skipDuplicates: true,
      });
    }
  }

  // 8. Seed Anonymous Suggestions
  const existingSuggestion = await prisma.suggestion.findFirst({
    where: { serverId: tufServer.id },
  });

  if (!existingSuggestion) {
    await prisma.suggestion.createMany({
      data: [
        {
          serverId: tufServer.id,
          authorHash: 'anon_crypto_hash_seed_1',
          title: 'Add dark/AMOLED theme switchable presets',
          description: 'Provide an option for users who prefer higher contrast or alternate dark mode shades (e.g. AMOLED Midnight).',
          status: 'UNDER_REVIEW',
        },
        {
          serverId: tufServer.id,
          authorHash: 'anon_crypto_hash_seed_2',
          title: 'Integrate markdown math rendering (KaTeX) in study channels',
          description: 'Students in mathematics and engineering courses would greatly benefit from LaTeX formula support in chat messages.',
          status: 'APPROVED',
        },
      ],
    });
  }

  // 9. Seed initial DM between Sneha and Hamza if missing
  const existingDM = await prisma.directConversation.findFirst({
    where: {
      isGroup: false,
      AND: [
        { participants: { some: { userId: sneha.id } } },
        { participants: { some: { userId: hamza.id } } },
      ],
    },
  });

  if (existingDM) {
    await prisma.message.updateMany({
      where: {
        directConversationId: existingDM.id,
        content: 'Hey Suleman, how is the backend and database integration looking?',
      },
      data: {
        content: 'Hey Hamza, how is the backend and database integration looking?',
      },
    });
  } else {
    const dm = await prisma.directConversation.create({
      data: {
        isGroup: false,
        participants: {
          create: [{ userId: sneha.id }, { userId: hamza.id }],
        },
      },
    });

    await prisma.message.createMany({
      data: [
        {
          directConversationId: dm.id,
          senderId: hamza.id,
          content: 'yaar kal uni aa rahi ho?',
        },
        {
          directConversationId: dm.id,
          senderId: sneha.id,
          content: 'haan probably, kyun?',
        },
      ],
    });
  }

  console.log('✅ Database seed completed successfully!');
  console.log('📋 Local Development Demo Credentials:');
  console.log('   User 1: sneha / demo1234   (email: sneha@demo.local)');
  console.log('   User 2: hamza / demo1234   (email: hamza@demo.local)');
  console.log('   User 3: fatima / demo1234  (email: fatima@demo.local)');
}
