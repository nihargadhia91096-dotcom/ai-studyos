import { clerkMiddleware } from "@clerk/express";

function clerkAuthMiddleware(options = {}) {
    const secretKey = process.env.CLERK_SECRET_KEY?.trim();

    if (secretKey) {
        if (
            process.env.NODE_ENV === "production" &&
            (secretKey.includes("replace-me") ||
                secretKey.includes("your_clerk") ||
                secretKey === "placeholder")
        ) {
            throw new Error(
                "CLERK_SECRET_KEY contains a placeholder value. Configure a real Clerk secret in production.",
            );
        }
        return clerkMiddleware(options);
    }

    if (process.env.NODE_ENV === "production") {
        throw new Error(
            "CLERK_SECRET_KEY must be configured when NODE_ENV=production.",
        );
    }

    return (req, res, next) => {
        req.auth = { isAuthenticated: false, userId: null };
        next();
    };
}

export { clerkAuthMiddleware };
