import { getAuth } from "@clerk/express";
import express from "express";
import { createConversationService } from "../services/conversation.service.js";
import { getRedisClient } from "../services/cache.service.js";
import { createRedisRateLimiter } from "../middleware/rate-limit.middleware.js";

let defaultConversationService;

async function getDefaultConversationService() {
    if (!defaultConversationService) {
        defaultConversationService = import("../services/prisma.service.js").then(
            ({ default: prisma }) => createConversationService(prisma),
        );
    }

    return defaultConversationService;
}

function createConversationRouter({
    getClerkId = (req) => getAuth(req).userId,
    getConversationService = getDefaultConversationService,
} = {}) {
    const router = express.Router();
    const conversationLimiter = createRedisRateLimiter({
        getClient: getRedisClient,
        keyPrefix: "studyos:ratelimit:conversation",
        limit: Number(process.env.CONVERSATION_RATE_LIMIT ?? 60),
        windowSeconds: Number(
            process.env.CONVERSATION_RATE_WINDOW_SECONDS ?? 60,
        ),
    });

    async function withIdentity(req, res, action) {
        let clerkId;
        let authResolutionFailed = false;

        try {
            clerkId = getClerkId(req);
        } catch {
            authResolutionFailed = true;
        }

        if (typeof clerkId !== "string" || !clerkId.trim()) {
            console.warn("Conversation request has no authenticated Clerk identity.", {
                method: req.method,
                path: req.path,
                authorizationHeaderPresent: Boolean(
                    req.get?.("authorization") || req.headers?.authorization,
                ),
                authResolutionFailed,
            });
            return res.status(401).json({
                success: false,
                message: "Authentication is required.",
            });
        }

        try {
            const identity = clerkId.trim();
            req.clerkId = identity;
            let allowed = false;
            await conversationLimiter(req, res, () => {
                allowed = true;
            });
            if (!allowed) {
                return;
            }
            return await action(await getConversationService(), identity);
        } catch (error) {
            const status = error.message === "Conversation not found." ? 404 : 400;

            console.error("Conversation API error:", error);
            return res.status(status).json({
                success: false,
                message: error.message,
            });
        }
    }

    router.get("/", async (req, res) => {
        return withIdentity(req, res, async (service, clerkId) => {
            const page = req.query?.page == null ? 1 : Number(req.query.page);
            const limit = req.query?.limit == null ? 20 : Number(req.query.limit);
            const result = await service.listConversations(clerkId, {
                page,
                limit,
            });

            return res.status(200).json({
                success: true,
                conversations: result.conversations,
                pagination: result.pagination,
            });
        });
    });

    router.post("/profile", async (req, res) => {
        return withIdentity(req, res, async (service, clerkId) => {
            if (
                typeof req.body?.email !== "string" ||
                req.body.email.length > 320
            ) {
                return res.status(400).json({
                    success: false,
                    message: "email must be a string of at most 320 characters.",
                });
            }
            if (
                req.body.name != null &&
                (typeof req.body.name !== "string" ||
                    req.body.name.length > 255)
            ) {
                return res.status(400).json({
                    success: false,
                    message: "name must be a string of at most 255 characters.",
                });
            }
            const user = await service.upsertUser({
                clerkId,
                email: req.body?.email,
                name: req.body?.name,
            });

            return res.status(200).json({ success: true, user });
        });
    });

    router.post("/", async (req, res) => {
        return withIdentity(req, res, async (service, clerkId) => {
            if (
                req.body?.title != null &&
                (typeof req.body.title !== "string" ||
                    req.body.title.trim().length === 0 ||
                    req.body.title.length > 120)
            ) {
                return res.status(400).json({
                    success: false,
                    message: "title must be a non-empty string of at most 120 characters.",
                });
            }
            const conversation = await service.createConversation({
                clerkId,
                title: req.body?.title,
            });

            return res.status(201).json({ success: true, conversation });
        });
    });

    router.get("/:conversationId", async (req, res) => {
        return withIdentity(req, res, async (service, clerkId) => {
            const messagePage =
                req.query?.messagePage == null
                    ? 1
                    : Number(req.query.messagePage);
            const messageLimit =
                req.query?.messageLimit == null
                    ? 50
                    : Number(req.query.messageLimit);
            const conversation = await service.getConversation(
                clerkId,
                req.params.conversationId,
                { messagePage, messageLimit },
            );

            if (!conversation) {
                return res.status(404).json({
                    success: false,
                    message: "Conversation not found.",
                });
            }

            return res.status(200).json({ success: true, conversation });
        });
    });

    router.post("/:conversationId/messages", async (req, res) => {
        return withIdentity(req, res, async (service, clerkId) => {
            if (
                typeof req.body?.role !== "string" ||
                typeof req.body?.content !== "string"
            ) {
                return res.status(400).json({
                    success: false,
                    message: "role and content must be strings.",
                });
            }
            if (req.body.content.trim().length === 0) {
                return res.status(400).json({
                    success: false,
                    message: "content must be a non-empty string.",
                });
            }
            if (req.body.content.length > 20_000) {
                return res.status(400).json({
                    success: false,
                    message: "content must be at most 20000 characters.",
                });
            }
            const message = await service.appendMessage({
                clerkId,
                conversationId: req.params.conversationId,
                role: req.body?.role,
                content: req.body?.content,
            });

            return res.status(201).json({ success: true, message });
        });
    });

    router.delete("/:conversationId", async (req, res) => {
        return withIdentity(req, res, async (service, clerkId) => {
            const deleted = await service.deleteConversation(
                clerkId,
                req.params.conversationId,
            );

            if (!deleted) {
                return res.status(404).json({
                    success: false,
                    message: "Conversation not found.",
                });
            }

            return res.status(204).send();
        });
    });

    return router;
}

export { createConversationRouter };
