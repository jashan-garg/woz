import { redirect } from 'next/navigation';
import { z } from 'zod';
import { googleAuthConfigured, signIn } from '../auth.ts';
import { isLocal } from '../lib/config.ts';
import { projectUser } from '../lib/projects.ts';
import { ConnectionsPanel } from './connections.tsx';
import { Assembly } from './assembly.tsx';
import './home.css';

const steps = [
    ['Trace the failure', 'Woz matches a Grafana alert with logs, traces and the exact commit deployed from GitHub.'],
    ['Test a fix', 'Your agent runs the failing tests in an isolated sandbox, then runs them again with its proposed patch.'],
    ['Review in Slack', 'See the evidence, test results and recovery plan in the original incident thread. You decide what ships.'],
];

export default async function Home({ searchParams }: {
    searchParams: Promise<{ incident?: string | string[]; error?: string | string[] }>;
}) {
    const { incident, error } = await searchParams;
    const existing = z.uuid().safeParse(incident);
    if (existing.success) redirect(`/incidents?incident=${existing.data}`);
    if (await projectUser()) redirect('/projects');

    const configured = googleAuthConfigured();
    const start = configured ? (
        <form action={async () => {
            'use server';
            if (!googleAuthConfigured()) redirect('/');
            await signIn('google', { redirectTo: '/projects' });
        }}>
            <button className="action"><img src="/google.svg" alt="" width="20" height="20" />Continue with Google</button>
        </form>
    ) : isLocal() ? (
        <a className="action" href="https://woz-staging.up.railway.app/projects">Open Woz staging ↗</a>
    ) : <p role="status">Google sign-in is unavailable.</p>;

    return (
        <main className="home">
            <header>
                <a className="brand" href="/" aria-label="Woz home">Woz</a>
                <nav>
                    <a href="#how">How it works</a>
                    <a href="#integrations">Integrations</a>
                    <a href="#pricing">Pricing</a>
                </nav>
                <button className="action" popoverTarget="login">Sign in <span>↗</span></button>
            </header>
            <div id="login" popover="auto">
                <button popoverTarget="login" popoverTargetAction="hide" aria-label="Close">×</button>
                <h2>Sign in to Woz</h2>
                {start}
            </div>
            <section className="hero">
                <div className="pitch">
                    <div className="eyebrow"><span /> Incident response agent</div>
                    <h1>Your always-on<br />AI engineer<span>.</span></h1>
                    <p>Woz investigates production failures, tests fixes in a sandbox, and sends recovery plans to Slack.</p>
                    <div className="hero-actions">
                        <button className="action" popoverTarget="login">Get started <span>→</span></button>
                        <a href="#integrations">Explore demo <span>↓</span></a>
                    </div>
                    {error && <p role="alert">Google sign-in failed. Try again.</p>}
                </div>
                <div className="scene" aria-hidden="true">
                    <Assembly />
                    <i /><i /><i /><i />
                </div>
            </section>
            <ConnectionsPanel />
            <section id="how">
                <h2>How it works</h2>
                <ol>{steps.map(([title, body]) => <li key={title}><h3>{title}</h3><p>{body}</p></li>)}</ol>
            </section>
            <section id="pricing">
                <div><h2>₹1,000 per project</h2><p>One agent. One-time payment. Razorpay test mode.</p></div>
                <button className="action" popoverTarget="login">Get started <span>→</span></button>
            </section>
        </main>
    );
}
