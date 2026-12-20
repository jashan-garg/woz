import type { NextRequest } from 'next/server';
import { googleAuthConfigured, handlers } from '../../../../auth.ts';

export function GET(request: NextRequest) {
    if (!googleAuthConfigured()) return new Response('Google sign-in is unavailable.', { status: 503 });
    return handlers.GET(request);
}

export function POST(request: NextRequest) {
    if (!googleAuthConfigured()) return new Response('Google sign-in is unavailable.', { status: 503 });
    return handlers.POST(request);
}
