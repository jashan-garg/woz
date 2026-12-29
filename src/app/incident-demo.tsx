'use client';

import { useState } from 'react';

const stages = [
    {
        label: 'Detect', heading: 'A two-kilo parcel fails the rate check.',
        text: 'The shipping endpoint fails twice, ten seconds apart. Woz opens one incident in the project’s Slack channel.',
        source: 'HTTP check', lines: ['GET /shipping-rate?weight=2', '500   Shipping rate failed', '500   Retry failed'],
    },
    {
        label: 'Trace', heading: 'The weight goes missing.',
        text: 'Woz follows the error log to its trace and deployed GitHub revision. The rate function drops the weight only when it equals two.',
        source: 'Grafana  /  GitHub', lines: ['span     shipping.rate', 'error    SHIPPING_WEIGHT_MISSING', 'file     src/rate.ts'],
    },
    {
        label: 'Test', heading: 'Reproduce first. Then test the fix.',
        text: 'Woz runs the repository tests in an isolated E2B sandbox. It tries the original weight in the calculation and reruns the same tests.',
        source: 'Sandbox  /  Node.js 24', lines: ['−  2 kg rate failed', '+  2 kg rate passed  ·  ₹75', '+  Other weights and validation passed'],
    },
    {
        label: 'Recover', heading: 'A person decides what ships.',
        text: 'Woz posts the proposed fix and test results in the original Slack thread. After the operator restores the healthy release, Woz confirms recovery.',
        source: 'Slack  /  Incident thread', lines: ['✓  Recovery proposal ready', '✓  GET /shipping-rate  ·  200', '✓  Incident resolved'],
    },
];

export function IncidentDemo() {
    const [step, setStep] = useState(0);
    const current = stages[step];
    return (
        <section id="how" aria-labelledby="demo-title">
            <div className="eyebrow"><span /> Incident replay · Shipping API</div>
            <h2 id="demo-title">From failure to recovery.</h2>
            <div className="stage-picker" role="group" aria-label="Investigation stage">
                {stages.map(({ label }, i) => (
                    <button key={label} type="button" aria-pressed={step === i} onClick={() => setStep(i)}>
                        <span>0{i + 1}</span> {label}
                    </button>
                ))}
            </div>
            <div className="replay" aria-live="polite" aria-atomic="true">
                <div>
                    <h3>{current.heading}</h3>
                    <p>{current.text}</p>
                    <button type="button" onClick={() => setStep((step + 1) % stages.length)}>
                        {stages[step + 1] ? `Next · ${stages[step + 1].label} →` : 'Replay ↺'}
                    </button>
                </div>
                <div className="console">
                    <span>{current.source}</span>
                    {current.lines.map(line => <code key={line}>{line}</code>)}
                </div>
            </div>
        </section>
    );
}
