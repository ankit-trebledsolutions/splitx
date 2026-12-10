import React, { useMemo } from 'react';
import { View, Text, ScrollView, TouchableOpacity, StyleSheet } from 'react-native';
import { Card, Chip, Initial, SectionLabel, firstNameOf, sameUser, tasksLook } from '../../../components/tasksUi';
import { formatTime, isToday } from '../../../utils/format';
import { useStyles, useTheme } from '../../../theme';

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// Monday 00:00 of this week, and the Sunday that ends it.
const weekOf = (now = new Date()) => {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  const end = new Date(start);
  end.setDate(end.getDate() + 6);
  return { start, end };
};

// "1 TO 7 DEC", "29 DEC TO 4 JAN"
const weekLabel = ({ start, end }) =>
  start.getMonth() === end.getMonth()
    ? `${start.getDate()} to ${end.getDate()} ${MONTHS[end.getMonth()]}`
    : `${start.getDate()} ${MONTHS[start.getMonth()]} to ${end.getDate()} ${MONTHS[end.getMonth()]}`;

const doneAt = (task) => new Date(task.completedAt ?? task.updatedAt ?? 0).getTime();

/**
 * A home's chores. "This week" is one card: each chore with whose turn it is
 * and a chip for where it stands (Done, Today, the day it is due). Under it,
 * "Fair share this month" counts what each person has ticked off.
 *
 * Tapping a chip ticks the chore (or unticks it); tapping the row opens it.
 */
const ChoresList = ({ tasks, members = [], currentUserId, onToggle, onOpenTask }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const look = tasksLook(theme);
  const week = useMemo(() => weekOf(), []);

  const { rows, share } = useMemo(() => {
    const monthStart = new Date();
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);

    // What is still to do, then what was done this week.
    const open = tasks.filter((task) => task.status !== 'done');
    const doneThisWeek = tasks.filter((task) => task.status === 'done' && doneAt(task) >= week.start.getTime());

    const counts = new Map();
    for (const task of tasks) {
      if (task.status !== 'done' || !task.completedBy || doneAt(task) < monthStart.getTime()) continue;
      const id = String(task.completedBy._id ?? task.completedBy);
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    const people = members
      .map((member) => ({ member, count: counts.get(String(member._id)) ?? 0 }))
      .sort((a, b) => b.count - a.count);
    return { rows: [...doneThisWeek, ...open], share: people };
  }, [tasks, members, week]);

  const most = Math.max(1, ...share.map((entry) => entry.count));
  const least = share.length ? share[share.length - 1].count : 0;

  const chipFor = (task) => {
    if (task.status === 'done') return { label: 'Done ✓', color: look.green, tint: look.greenTint };
    if (!task.dueAt) return { label: 'To do', color: theme.textSoft, tint: look.pill };
    const due = new Date(task.dueAt);
    if (isToday(task.dueAt)) return { label: 'Today', color: look.orange, tint: look.orangeTint };
    if (due.getTime() < Date.now()) return { label: 'Late', color: look.red, tint: look.redTint };
    const far = due.getTime() - Date.now() > 6 * 24 * 60 * 60 * 1000;
    return {
      label: far ? `${due.getDate()} ${MONTHS[due.getMonth()][0]}${MONTHS[due.getMonth()].slice(1).toLowerCase()}` : DAYS[due.getDay()],
      color: look.blue,
      tint: look.blueTint,
    };
  };

  const subtitleFor = (task) => {
    const person = task.assignees?.[0];
    const turn = !person ? 'Nobody yet' : sameUser(person, currentUserId) ? 'Your turn' : `${firstNameOf(person)}'s turn`;
    if (task.status === 'done') {
      const by = task.completedBy;
      if (by && !sameUser(by, person)) return `${turn} · done by ${sameUser(by, currentUserId) ? 'you' : firstNameOf(by)}`;
      return turn;
    }
    if (!task.dueAt) return turn;
    const due = new Date(task.dueAt);
    const when = isToday(task.dueAt) ? formatTime(due) : `${DAYS[due.getDay()]} ${formatTime(due)}`;
    return `${turn} · ${when}${task.alert ? ' · reminder' : ''}`;
  };

  return (
    <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <SectionLabel title={`This week · ${weekLabel(week)}`} />
      <Card style={styles.card}>
        {rows.length ? (
          rows.map((task, index) => {
            const person = task.assignees?.[0];
            const chip = chipFor(task);
            return (
              <TouchableOpacity
                key={task._id}
                style={[styles.row, index < rows.length - 1 && styles.rowLine]}
                activeOpacity={0.85}
                onPress={() => onOpenTask?.(task)}
              >
                {person ? (
                  <Initial user={person} size={28} />
                ) : (
                  <View style={styles.nobody}>
                    <Text style={styles.nobodyText}>?</Text>
                  </View>
                )}
                <View style={styles.body}>
                  <Text style={styles.title} numberOfLines={1}>
                    {task.title}
                  </Text>
                  <Text style={styles.sub} numberOfLines={1}>
                    {subtitleFor(task)}
                  </Text>
                </View>
                <Chip
                  {...chip}
                  onPress={() => onToggle?.(task)}
                  accessibilityLabel={task.status === 'done' ? `${task.title}: done. Tap to undo` : `Mark ${task.title} done`}
                />
              </TouchableOpacity>
            );
          })
        ) : (
          <Text style={styles.empty}>No chores yet. Tap + Chore to add the first one.</Text>
        )}
      </Card>

      {share.length ? (
        <>
          <SectionLabel title="Fair share this month" />
          <Card style={styles.card}>
            {share.map(({ member, count }, index) => {
              const behind = count === least && least < most;
              return (
                <View key={member._id} style={[styles.row, index < share.length - 1 && styles.rowLine]}>
                  <Initial user={member} size={28} />
                  <View style={styles.body}>
                    <Text style={styles.title} numberOfLines={1}>
                      {sameUser(member, currentUserId) ? 'You' : firstNameOf(member)}
                    </Text>
                    <View style={styles.track}>
                      <View
                        style={[
                          styles.fill,
                          { width: `${Math.round((count / most) * 100)}%`, backgroundColor: behind ? look.orange : look.greenFill },
                        ]}
                      />
                    </View>
                  </View>
                  <Text style={styles.count}>{count} done</Text>
                </View>
              );
            })}
          </Card>
        </>
      ) : null}
    </ScrollView>
  );
};

const makeStyles = (theme) => {
  const look = tasksLook(theme);
  return StyleSheet.create({
    content: { paddingHorizontal: 20, paddingBottom: 110 },
    card: { paddingVertical: 6, marginTop: 4 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 14 },
    rowLine: { borderBottomWidth: 1, borderBottomColor: look.line },
    body: { flex: 1 },
    title: { color: theme.text, fontSize: 15, fontWeight: '700' },
    sub: { color: theme.textMuted, fontSize: 14, marginTop: 3 },
    nobody: {
      width: 28,
      height: 28,
      borderRadius: 14,
      backgroundColor: look.pill,
      alignItems: 'center',
      justifyContent: 'center',
    },
    nobodyText: { color: theme.textMuted, fontSize: 13, fontWeight: '800' },
    empty: { color: theme.textMuted, fontSize: 14, textAlign: 'center', paddingVertical: 22 },
    track: { height: 6, borderRadius: 3, backgroundColor: look.pill, marginTop: 8, overflow: 'hidden' },
    fill: { height: 6, borderRadius: 3, minWidth: 0 },
    count: { color: theme.textMuted, fontSize: 15, marginLeft: 8 },
  });
};

export default ChoresList;
