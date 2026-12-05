import client from './client';
import { phoneTimeZone } from '../utils/spending';

const withTz = (params = {}) => {
  const tz = phoneTimeZone();
  return tz ? { ...params, tz } : params;
};

export const fetchTasks = async (groupId) => {
  const { data } = await client.get(`/groups/${groupId}/tasks`);
  return data.data.tasks;
};

// My Day: what is due today (in this phone's time zone) or overdue and open,
// across every group, each task carrying group: { _id, name, groupType }.
export const fetchMyDay = async () => {
  let tz;
  try {
    tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    // The server falls back to India.
  }
  const { data } = await client.get('/tasks/my-day', { params: tz ? { tz } : {} });
  return data.data.tasks;
};

export const createTask = async (groupId, payload) => {
  const { data } = await client.post(`/groups/${groupId}/tasks`, payload);
  return data.data.task;
};

export const fetchTask = async (taskId) => {
  const { data } = await client.get(`/tasks/${taskId}`);
  return data.data.task;
};

export const updateTask = async (taskId, payload) => (await updateTaskWithNext(taskId, payload)).task;

/**
 * The same change, with what came of it: ticking a repeating task done makes
 * the next one on the server (Just me module), returned here as `next` so it
 * can be shown straight away. `next` is null otherwise.
 */
export const updateTaskWithNext = async (taskId, payload) => {
  const { data } = await client.patch(`/tasks/${taskId}`, payload, { params: withTz() });
  return { task: data.data.task, next: data.data.next ?? null };
};

// A personal task: no group, only its owner sees it.
export const createPersonalTask = async (payload) => {
  const { data } = await client.post('/tasks', payload);
  return data.data.task;
};

/**
 * My personal tasks: { tasks, hasMore }. status open | done; from / to are
 * ISO times on dueAt (on completedAt for done); undated: true for ones with no date.
 */
export const fetchMyTasks = async ({ status, from, to, undated, offset = 0, limit = 200 } = {}) => {
  const params = { offset, limit };
  if (status) params.status = status;
  if (from) params.from = new Date(from).toISOString();
  if (to) params.to = new Date(to).toISOString();
  if (undated !== undefined) params.undated = undated;
  const { data } = await client.get('/tasks/mine', { params });
  return data.data;
};

export const deleteTask = async (taskId) => {
  await client.delete(`/tasks/${taskId}`);
};
