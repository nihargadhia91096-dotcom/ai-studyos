import assert from "node:assert/strict";
import test from "node:test";
import { createConversationRouter } from "../src/routes/conversation.routes.js";

function createResponse() {
    return {
        body: undefined,
        statusCode: undefined,
        sent: false,
        json(body) {
            this.body = body;
            return this;
        },
        send() {
            this.sent = true;
            return this;
        },
        status(code) {
            this.statusCode = code;
            return this;
        },
    };
}

function getRouteHandler(router, method, path) {
    const layer = router.stack.find(
        (candidate) =>
            candidate.route?.path === path && candidate.route.methods[method],
    );

    assert.ok(layer, `${method.toUpperCase()} ${path} should be registered`);
    return layer.route.stack[0].handle;
}

test("conversation routes refuse requests without a trusted identity", async () => {
    const router = createConversationRouter({
        getConversationService: async () => {
            throw new Error("The service should not be resolved.");
        },
    });
    const response = createResponse();

    await getRouteHandler(router, "get", "/")({}, response);

    assert.equal(response.statusCode, 401);
    assert.deepEqual(response.body, {
        success: false,
        message: "Authentication is required.",
    });
});

test("conversation routes use the resolved identity instead of request data", async () => {
    const calls = [];
    const router = createConversationRouter({
        getClerkId: () => "clerk_trusted",
        getConversationService: async () => ({
            createConversation: async (input) => {
                calls.push(input);
                return { id: "conversation_1", title: input.title };
            },
        }),
    });

    test("conversation list route parses and returns pagination", async () => {
        const calls = [];
        const router = createConversationRouter({
            getClerkId: () => "clerk_trusted",
            getConversationService: async () => ({
                listConversations: async (clerkId, options) => {
                    calls.push([clerkId, options]);
                    return {
                        conversations: [{ id: "conversation_1" }],
                        pagination: {
                            page: 2,
                            limit: 5,
                            total: 6,
                            totalPages: 2,
                        },
                    };
                },
            }),
        });
        const response = createResponse();

        await getRouteHandler(router, "get", "/")(
            { query: { page: "2", limit: "5" } },
            response,
        );

        assert.deepEqual(calls, [["clerk_trusted", { page: 2, limit: 5 }]]);
        assert.equal(response.statusCode, 200);
        assert.deepEqual(response.body.pagination, {
            page: 2,
            limit: 5,
            total: 6,
            totalPages: 2,
        });
    });
    const response = createResponse();

    await getRouteHandler(router, "post", "/")(
        {
            body: {
                clerkId: "clerk_untrusted",
                title: "Physics notes",
            },
        },
        response,
    );

    assert.deepEqual(calls, [
        { clerkId: "clerk_trusted", title: "Physics notes" },
    ]);
    assert.equal(response.statusCode, 201);
    assert.deepEqual(response.body, {
        success: true,
        conversation: { id: "conversation_1", title: "Physics notes" },
    });
});

test("conversation route rejects an invalid title", async () => {
    let conversationCreated = false;
    const router = createConversationRouter({
        getClerkId: () => "clerk_trusted",
        getConversationService: async () => {
            return {
                createConversation: async () => {
                    conversationCreated = true;
                    return { id: "conversation_1" };
                },
            };
        },
    });
    const response = createResponse();

    await getRouteHandler(router, "post", "/")(
        { body: { title: " ".repeat(4) } },
        response,
    );

    assert.equal(conversationCreated, false);
    assert.equal(response.statusCode, 400);
    assert.equal(
        response.body.message,
        "title must be a non-empty string of at most 120 characters.",
    );
});
