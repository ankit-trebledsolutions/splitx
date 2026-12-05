import client from './client';
import { phoneTimeZone } from '../utils/spending';

// { balance, upcomingTrips, tasks, recentExpenses } for the dashboard, and
// (Just me module) spending, today and nextReminder, in this phone's time zone.
export const fetchHome = async () => {
  const tz = phoneTimeZone();
  const { data } = await client.get('/home', { params: tz ? { tz } : {} });
  return data.data;
};
