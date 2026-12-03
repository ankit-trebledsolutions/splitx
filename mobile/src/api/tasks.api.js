import client from './client';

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

export const updateTask = async (taskId, payload) => {
  const { data } = await client.patch(`/tasks/${taskId}`, payload);
  return data.data.task;
};

export const deleteTask = async (taskId) => {
  await client.delete(`/tasks/${taskId}`);
};
