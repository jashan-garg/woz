'use client';

import { useState } from 'react';

const tools = [
    { key: 'github', name: 'GitHub', text: 'Woz matches the failing request to a deployed commit, then reads the code and tests from that release.' },
    { key: 'grafana', name: 'Grafana', text: 'Woz follows the trace ID in an error log to the failing operation, then checks how many requests failed.' },
    { key: 'slack', name: 'Slack', text: 'Get the alert, the diagnosis and the sandbox results in one thread. Ask follow-up questions in your project’s channel.' },
    { key: 'vscode', name: 'VS Code', text: 'Woz follows imports across your project and shows you a diff before you apply a fix.' },
];

// The four paths share a single wire pattern, reflected around the processor.
const wire = 'M90 90 H167 Q178 90 186 98 L239 151 Q247 159 258 159 H272';

export function Integrations() {
    const [index, select] = useState(0);
    const current = tools[index];
    return (
        <section id="integrations" aria-labelledby="integrations-title">
            <div className="integration-copy">
                <h2 className="eyebrow" id="integrations-title"><span /> Integrations</h2>
                <div aria-live="polite" aria-atomic="true">
                    <h3>{current.name}</h3>
                    <p>{current.text}</p>
                </div>
                <div className="tool-controls">
                    <button aria-label="Previous integration" onClick={() => select((index + tools.length - 1) % tools.length)}>←</button>
                    <span>0{index + 1} / 0{tools.length}</span>
                    <button aria-label="Next integration" onClick={() => select((index + 1) % tools.length)}>→</button>
                </div>
            </div>
            <div className="circuit" role="group" aria-label="Explore an integration">
                <svg aria-hidden="true" viewBox="0 0 640 380" fill="none">
                    {tools.map(({ key }, i) => (
                        <g key={key} data-selected={i === index}
                            transform={`translate(320 190) scale(${i < 2 ? 1 : -1} ${i % 2 ? -1 : 1}) translate(-320 -190)`}>
                            <path className="etch" d="M0 90H90 M90 78H175Q186 78 194 86L247 139Q255 147 266 147H276 M90 102H159Q170 102 178 110L231 163Q239 171 250 171H276 M125 56H181L204 79 M158 151H194L222 179H260 M274 0V46L293 65V140 M308 140V28"/>
                            <circle cx="125" cy="56" r="3" /><circle cx="158" cy="151" r="3" /><circle cx="308" cy="28" r="3" />
                            <path className="wire" d={wire} />
                            <path className="pulse" pathLength="100" d={wire} />
                        </g>
                    ))}
                </svg>
                <div className="processor" aria-hidden="true"><img src="/woz.svg" alt="" /></div>
                {tools.map(({ key, name }, i) => (
                    <button key={key} className="socket" type="button" aria-pressed={index === i} onClick={() => select(i)}>
                        <img src={`/${key}.svg`} alt="" />
                        <span>{name}</span>
                    </button>
                ))}
            </div>
        </section>
    );
}
