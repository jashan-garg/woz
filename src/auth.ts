import NextAuth, { type DefaultSession } from 'next-auth';
import Google from 'next-auth/providers/google';

declare module 'next-auth' {
    interface Session {
        user: DefaultSession['user'] & { id: string };
    }
}

export function googleAuthConfigured() {
    return Boolean(
        process.env.AUTH_URL &&
        (process.env.AUTH_SECRET?.length ?? 0) >= 32 &&
        process.env.AUTH_GOOGLE_ID &&
        process.env.AUTH_GOOGLE_SECRET
    );
}

export const { handlers, auth, signIn, signOut } = NextAuth({
    trustHost: Boolean(process.env.AUTH_URL),
    providers: [Google({ checks: ['pkce', 'state', 'nonce'] })],
    pages: { signIn: '/', error: '/' },
    callbacks: {
        signIn({ account, profile }) {
            return account?.provider === 'google' && profile?.email_verified === true;
        },
        jwt({ token, account }) {
            // Google's subject stays stable across sign-ins and email changes.
            if (account?.provider === 'google') token.sub = account.providerAccountId;
            return token;
        },
        session({ session, token }) {
            session.user.id = token.sub ?? '';
            return session;
        },
    },
});
