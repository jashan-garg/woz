import { eq } from 'drizzle-orm';
import { required } from '../../../lib/config.ts';
import { database } from '../../../lib/db.ts';
import { projectAlertSecret, projectSlackConfigured } from '../../../lib/project-slack-api.ts';
import { projectSlackLinks } from '../../../lib/schema.ts';
import { connectSlack, disconnectSlack } from '../slack-actions.ts';
import styles from '../projects.module.css';

const notices: Record<string, string> = {
    unavailable: 'Slack is unavailable on this deployment.',
    cancelled: 'Slack authorization was cancelled.',
    'in-use': 'This channel is already linked to a project.',
    channel: 'Invite Woz to an unshared channel in this workspace, then connect again.',
    project: 'Restore this project before connecting Slack.',
    failed: 'Slack could not complete the connection. Try again.',
};

export async function SlackSettings({ projectId, archived, status }: { projectId: string; archived: boolean; status?: string }) {
    const [link] = await database().select({
        id: projectSlackLinks.id, channelName: projectSlackLinks.channelName,
    }).from(projectSlackLinks).where(eq(projectSlackLinks.projectId, projectId));
    const configured = projectSlackConfigured();
    const notice = status && Object.hasOwn(notices, status) ? notices[status] : null;

    return (
        <section className={styles.slackSettings} aria-label="Slack">
            <div className={styles.settingsRow}>
                <div>
                    <h2>Slack</h2>
                    {link ? <p><strong>#{link.channelName.replace(/^#/, '')}</strong>{archived ? ' · Paused while archived' : ' · Mention @Woz Projects to chat'}</p>
                        : <p>{configured ? 'Choose a channel for chat and incident alerts.' : 'Slack setup pending.'}</p>}
                </div>
                <div className={styles.slackActions}>
                    {configured && !archived && (
                        <form action={connectSlack.bind(null, projectId)}>
                            <button className={styles.secondaryButton}>{link ? 'Change channel' : 'Connect Slack'}</button>
                        </form>
                    )}
                    {link && (
                        <form action={disconnectSlack.bind(null, projectId, link.id)}>
                            <button className={styles.secondaryButton}>Unlink</button>
                        </form>
                    )}
                </div>
                {notice && <p className={styles.error} role="status">{notice}</p>}
            </div>
            {configured && link && !archived && (
                <details className={styles.slackCredentials}>
                    <summary>Grafana alert setup</summary>
                    <p>Use this URL in a Grafana webhook contact point. Enable HMAC-SHA256 and set the timestamp header to <code>X-Grafana-Alerting-Timestamp</code>.</p>
                    <label>Webhook URL
                        <input readOnly value={new URL(`/api/webhooks/grafana/projects/${link.id}`, required('AUTH_URL')).href} />
                    </label>
                    <label>Signing secret
                        <input readOnly value={projectAlertSecret(link.id)} />
                    </label>
                    <p>Changing or unlinking a channel removes its alert setup and Woz’s chat history for that link.</p>
                </details>
            )}
        </section>
    );
}
