import client from './client';

/**
 * "Tell Daizo": say (or type) what you want, get back drafts to confirm.
 * Nothing is saved until commit (Tell Daizo voice spec, Dec 2026).
 */

const tzOf = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return undefined; // The server falls back to India.
  }
};

/**
 * recording: { uri, name, type } from the recorder. groupId null = Just me / Home.
 * context (optional): { focus: 'itinerary' } when opened from a trip's
 * itinerary, and { followUpId } to answer the question in an earlier draft
 * ("Which market?") so the server keeps the conversation.
 */
export const askByVoice = async (recording, groupId, source = 'phone', context = {}) => {
  const form = new FormData();
  form.append('audio', { uri: recording.uri, name: recording.name, type: recording.type });
  if (groupId) form.append('groupId', groupId);
  if (context.focus) form.append('focus', context.focus);
  if (context.followUpId) form.append('followUpId', context.followUpId);
  const tz = tzOf();
  if (tz) form.append('tz', tz);
  form.append('source', source);
  const { data } = await client.post('/assistant/voice', form, {
    headers: { 'Content-Type': 'multipart/form-data' },
    timeout: 60000,
  });
  return data.data;
};

export const askByText = async (text, groupId, source = 'phone', context = {}) => {
  const { data } = await client.post('/assistant/text', {
    text,
    ...(groupId ? { groupId } : {}),
    ...(context.focus ? { focus: context.focus } : {}),
    ...(context.followUpId ? { followUpId: context.followUpId } : {}),
    tz: tzOf(),
    source,
  });
  return data.data;
};

export const commitDraft = async (draftId, edits = {}, source = 'phone') => {
  const { data } = await client.post('/assistant/commit', { draftId, edits, source });
  return data.data.created;
};

/**
 * Speech to text only, for the "Anything else?" box on Plan with AI: no
 * drafts, nothing saved, no credits. Hindi or Hinglish comes back as English.
 * The app shows the mic only when /app/release lists features.transcribe.
 */
export const transcribe = async (recording) => {
  const form = new FormData();
  form.append('audio', { uri: recording.uri, name: recording.name, type: recording.type });
  const tz = tzOf();
  if (tz) form.append('tz', tz);
  const { data } = await client.post('/assistant/transcribe', form, {
    headers: { 'Content-Type': 'multipart/form-data' },
    timeout: 60000,
  });
  return data.data?.text ?? '';
};

/**
 * A full trip plan can take longer than a request should wait: the server
 * answers 202 with { jobId }, and this asks every 2 seconds until it is done.
 * Job: { status: 'working' | 'done' | 'failed', result, message }.
 */
export const waitForAssistantJob = async (jobId, { isAlive = () => true, limitMs = 90000 } = {}) => {
  const started = Date.now();
  while (Date.now() - started < limitMs) {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    if (!isAlive()) return null;
    const { data } = await client.get(`/assistant/jobs/${jobId}`);
    const job = data.data;
    if (job?.status === 'done') return job.result;
    if (job?.status === 'failed') throw new Error(job.message || 'Daizo could not make that plan. Try again.');
  }
  throw new Error('That is taking too long. Try again in a minute.');
};
