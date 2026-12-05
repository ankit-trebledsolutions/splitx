const asyncHandler = require('../utils/asyncHandler');
const taskService = require('../services/task.service');

const listTasks = asyncHandler(async (req, res) => {
  const tasks = await taskService.listTasks(req.params.groupId, req.user._id, { list: req.query.list });
  res.json({ success: true, data: { tasks } });
});

const myDay = asyncHandler(async (req, res) => {
  const { tasks, day } = await taskService.myDay(req.user._id, req.query.tz);
  res.json({ success: true, data: { tasks, day } });
});

const createTask = asyncHandler(async (req, res) => {
  const task = await taskService.createTask(req.user._id, req.params.groupId, req.body);
  res.status(201).json({ success: true, data: { task } });
});

const getTask = asyncHandler(async (req, res) => {
  const task = await taskService.getTaskForMember(req.params.taskId, req.user._id);
  res.json({ success: true, data: { task } });
});

// `next` is there when ticking a repeating task made the next one.
const updateTask = asyncHandler(async (req, res) => {
  const { task, next } = await taskService.updateTask(req.params.taskId, req.user._id, req.body, {
    tz: req.query.tz,
  });
  res.json({ success: true, data: next ? { task, next } : { task } });
});

// POST /tasks: a personal task, in no group.
const createPersonalTask = asyncHandler(async (req, res) => {
  const task = await taskService.createPersonalTask(req.user._id, req.body);
  res.status(201).json({ success: true, data: { task } });
});

const listMine = asyncHandler(async (req, res) => {
  const data = await taskService.listMine(req.user._id, req.query);
  res.json({ success: true, data });
});

const deleteTask = asyncHandler(async (req, res) => {
  await taskService.deleteTask(req.params.taskId, req.user._id);
  res.json({ success: true, message: 'Task deleted' });
});

module.exports = { listTasks, myDay, listMine, createTask, createPersonalTask, getTask, updateTask, deleteTask };
