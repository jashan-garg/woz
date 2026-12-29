import { redirect } from 'next/navigation';
import { z } from 'zod';
import { googleAuthConfigured, signIn } from '../auth.ts';
import { isLocal } from '../lib/config.ts';
import { projectUser } from '../lib/projects.ts';
import { Integrations } from './integrations.tsx';
import { Assembly } from './assembly.tsx';
import { IncidentDemo } from './incident-demo.tsx';
import './home.css';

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
                <nav aria-label="On this page">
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
                        <a href="#how">Explore demo <span>↓</span></a>
                    </div>
                    {error && <p role="alert">Google sign-in failed. Try again.</p>}
                </div>
                <div className="scene" aria-hidden="true">
                    <Assembly />
                    <i /><i /><i /><i />
                </div>
            </section>
            <IncidentDemo />
            <Integrations />
            <section id="pricing" aria-labelledby="pricing-title">
                <div>
                    <div className="eyebrow"><span /> Pricing</div>
                    <h2 id="pricing-title">₹1,000 per project</h2>
                    <p>A single payment activates one agent for your project.</p>
                    <div className="checkout">
                        <button className="action" popoverTarget="login">Get started <span>→</span></button>
                        <small>Razorpay test mode · No real charge</small>
                    </div>
                </div>
                <div className="questions">
                    <details>
                        <summary>What does one agent cover?</summary>
                        <p>One project has its own agent for incident investigations, Slack chat and code review in VS Code. Each additional project needs its own agent.</p>
                    </details>
                    <details>
                        <summary>Can I try Woz before checkout?</summary>
                        <p>Yes. <a href="#how">Explore the shipping incident</a> without signing in. You can also sign in and set up a project before activating the agent.</p>
                    </details>
                    <details>
                        <summary>Can Woz deploy a fix on its own?</summary>
                        <p>No. Woz tests a proposed change in a sandbox and sends the results to Slack. You review the patch and decide what to deploy.</p>
                    </details>
                </div>
            </section>
            <footer>
                <a className="brand" href="/">Woz</a>
                <span>Built by <a href="https://github.com/jashan-garg">Jashan Garg ↗</a></span>
            </footer>
        </main>
    );
}
