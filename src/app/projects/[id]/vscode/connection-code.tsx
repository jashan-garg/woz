'use client';

import { useActionState, useRef, useState } from 'react';
import styles from '../../projects.module.css';
import { generateVscodeCode, type CodeState } from './actions.ts';

export function ConnectionCode({ projectId }: { projectId: string }) {
    const [state, generate, pending] = useActionState<CodeState, FormData>(generateVscodeCode.bind(null, projectId), {});
    const [copiedCode, setCopiedCode] = useState('');
    const field = useRef<HTMLInputElement>(null);
    return (
        <form className={styles.form} action={generate}>
            <button className={styles.primary} disabled={pending}>
                {pending ? 'Generating…' : 'Generate connection code'}
            </button>
            {state.error && <p className={styles.error} role="status">{state.error}</p>}
            {state.code && (
                <>
                    <label htmlFor="vscode-connection-code">Connection code
                        <input id="vscode-connection-code" ref={field} value={state.code} readOnly />
                    </label>
                    <p className="secondary">Paste this code into the Woz panel in VS Code within five minutes.</p>
                    <button className={styles.secondaryButton} type="button" onClick={async () => {
                        try {
                            await navigator.clipboard.writeText(state.code!);
                            setCopiedCode(state.code!);
                        } catch {
                            field.current?.select();
                        }
                    }}>{copiedCode === state.code ? 'Copied' : 'Copy code'}</button>
                </>
            )}
        </form>
    );
}
