const MAX_TITLE_LENGTH = 120;
const MAX_MESSAGE_LENGTH = 20_000;
const MESSAGE_ROLES = new Set(["USER", "ASSISTANT"]);

function requireText(value, field, maxLength) {
    if (typeof value !== "string" || !value.trim()) {
        throw new Error(`${field} must be a non-empty string.`);
    }

    const normalized = value.trim();

    if (normalized.length > maxLength) {
        throw new Error(`${field} must be at most ${maxLength} characters.`);
    }

    return normalized;
}

function createConversationService(prisma) {
    if (!prisma?.user || !prisma?.conversation || !prisma?.message) {
        throw new Error("A Prisma client is required for conversation storage.");
    }

    async function upsertUser({ clerkId, email, name }) {
        const normalizedClerkId = requireText(clerkId, "clerkId", 255);
        const normalizedEmail = requireText(email, "email", 320).toLowerCase();
        const normalizedName = name ? requireText(name, "name", 255) : null;

        return prisma.user.upsert({
            where: { clerkId: normalizedClerkId },
            update: {
                email: normalizedEmail,
                name: normalizedName,
            },
            create: {
                clerkId: normalizedClerkId,
                email: normalizedEmail,
                name: normalizedName,
            },
        });
    }

    async function createConversation({ clerkId, title = "New conversation" }) {
        const normalizedClerkId = requireText(clerkId, "clerkId", 255);
        const normalizedTitle = requireText(title, "title", MAX_TITLE_LENGTH);

        return prisma.conversation.create({
            data: {
                title: normalizedTitle,
                user: {
                    connect: { clerkId: normalizedClerkId },
                },
            },
        });
    }

    async function listConversations(clerkId, { page = 1, limit = 20 } = {}) {
        const normalizedClerkId = requireText(clerkId, "clerkId", 255);
        if (!Number.isInteger(page) || page < 1) {
            throw new Error("page must be a positive integer.");
        }
        if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
            throw new Error("limit must be an integer between 1 and 100.");
        }

        const where = { user: { clerkId: normalizedClerkId } };
        const [conversations, total] = await Promise.all([
            prisma.conversation.findMany({
                where,
                orderBy: { updatedAt: "desc" },
                skip: (page - 1) * limit,
                take: limit,
                select: {
                    id: true,
                    title: true,
                    createdAt: true,
                    updatedAt: true,
                    _count: {
                        select: { messages: true },
                    },
                },
            }),
            prisma.conversation.count({ where }),
        ]);

        return {
            conversations,
            pagination: {
                page,
                limit,
                total,
                totalPages: Math.ceil(total / limit),
            },
        };
    }

    async function getConversation(
        clerkId,
        conversationId,
        { messagePage = 1, messageLimit = 50, includeMessages = true } = {},
    ) {
        const normalizedClerkId = requireText(clerkId, "clerkId", 255);
        const normalizedConversationId = requireText(
            conversationId,
            "conversationId",
            255,
        );
        if (!Number.isInteger(messagePage) || messagePage < 1) {
            throw new Error("messagePage must be a positive integer.");
        }
        if (!Number.isInteger(messageLimit) || messageLimit < 1 || messageLimit > 200) {
            throw new Error("messageLimit must be an integer between 1 and 200.");
        }

        const conversation = await prisma.conversation.findFirst({
            where: {
                id: normalizedConversationId,
                user: { clerkId: normalizedClerkId },
            },
        });
        if (!conversation || !includeMessages) {
            return conversation;
        }

        const messageWhere = { conversationId: normalizedConversationId };
        const [messages, total] = await Promise.all([
            prisma.message.findMany({
                where: messageWhere,
                orderBy: { createdAt: "asc" },
                skip: (messagePage - 1) * messageLimit,
                take: messageLimit,
            }),
            prisma.message.count({ where: messageWhere }),
        ]);

        return {
            ...conversation,
            messages,
            messagePagination: {
                page: messagePage,
                limit: messageLimit,
                total,
                totalPages: Math.ceil(total / messageLimit),
            },
        };
    }

    async function appendMessage({ clerkId, conversationId, role, content }) {
        const conversation = await getConversation(
            clerkId,
            conversationId,
            { includeMessages: false },
        );

        if (!conversation) {
            throw new Error("Conversation not found.");
        }

        const normalizedRole = requireText(role, "role", 16).toUpperCase();

        if (!MESSAGE_ROLES.has(normalizedRole)) {
            throw new Error("role must be USER or ASSISTANT.");
        }

        const normalizedContent = requireText(content, "content", MAX_MESSAGE_LENGTH);

        const messageData = {
            role: normalizedRole,
            content: normalizedContent,
            conversation: {
                connect: { id: conversation.id },
            },
        };

        if (typeof prisma.$transaction === "function") {
            const operations = [
                prisma.message.create({ data: messageData }),
                prisma.conversation.update({
                    where: { id: conversation.id },
                    data: { updatedAt: new Date() },
                }),
            ];
            const [message] = await prisma.$transaction(operations);
            return message;
        }

        await prisma.conversation.update({
            where: { id: conversation.id },
            data: { updatedAt: new Date() },
        });
        return prisma.message.create({ data: messageData });
    }

    async function deleteConversation(clerkId, conversationId) {
        const normalizedClerkId = requireText(clerkId, "clerkId", 255);
        const normalizedConversationId = requireText(
            conversationId,
            "conversationId",
            255,
        );

        const result = await prisma.conversation.deleteMany({
            where: {
                id: normalizedConversationId,
                user: { clerkId: normalizedClerkId },
            },
        });

        return result.count === 1;
    }

    return {
        appendMessage,
        createConversation,
        deleteConversation,
        getConversation,
        listConversations,
        upsertUser,
    };
}

export { createConversationService };
