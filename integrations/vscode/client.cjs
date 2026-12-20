'use strict';

const defaultOrigin = 'https://woz-staging.up.railway.app';

const errors = {
    agent_subscription_required: 'Activate the project agent from Billing in the Woz dashboard.',
    connection_unavailable: 'This project connection is unavailable. It may have been archived or revoked.',
    invalid_code: 'This code has expired or was already used. Generate a new code in Woz.',
    invalid_request: 'Check the connection code or the message and try again.',
    context_too_large: 'The message or its attachments are too large.',
    generation_failed: 'GPT-6 Luna could not complete the request. Try again.',
};

function wozOrigin(value = defaultOrigin) {
    let url;
    try {
        url = new URL(value);
    } catch {
        throw new Error('Enter the Woz dashboard origin in your user settings.');
    }
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) ||
        url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
        throw new Error('Use an HTTPS dashboard origin, or loopback HTTP for local development.');
    }
    return url.origin;
}

async function request(origin, path, { token, method = 'GET', body } = {}) {
    let response;
    try {
        response = await fetch(new URL(path, wozOrigin(origin)), {
            method,
            headers: {
                ...(token && { authorization: 'Bearer ' + token }),
                ...(body && { 'content-type': 'application/json' }),
            },
            body: body && JSON.stringify(body),
            redirect: 'error',
            signal: AbortSignal.timeout(60_000),
        });
    } catch {
        throw new Error('Could not reach Woz. Check the dashboard URL and try again.');
    }
    if (response.status === 204) return null;
    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload) {
        const message = payload?.error && Object.hasOwn(errors, payload.error) ? errors[payload.error] : null;
        throw new Error(message ?? `Woz did not accept the request (HTTP ${response.status}).`);
    }
    return payload;
}

module.exports = { defaultOrigin, wozOrigin, request };
