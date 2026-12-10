import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { peekSaved, readSaved, writeSaved } from '../utils/savedTotals';

/**
 * [saved, save] for one screen's last totals (see utils/savedTotals.js).
 * `saved` is what the phone kept from last time (undefined until known, and
 * when there is nothing); `save(value)` keeps the server's newest answer.
 * Once saved here, an older copy still being read from the phone is dropped.
 * A null `name` (nothing known yet to name it by) saves and reads nothing.
 */
const useSavedTotals = (name) => {
  const { user } = useAuth();
  const userId = user?._id;
  const [saved, setSaved] = useState(() => peekSaved(userId, name));
  const fresh = useRef(false);

  useEffect(() => {
    fresh.current = false;
    const inMemory = peekSaved(userId, name);
    setSaved(inMemory);
    if (inMemory !== undefined || !userId || !name) return undefined;
    let active = true;
    readSaved(userId, name).then((value) => {
      if (active && !fresh.current && value !== undefined) setSaved(value);
    });
    return () => {
      active = false;
    };
  }, [userId, name]);

  const save = useCallback(
    (value) => {
      if (value == null) return;
      fresh.current = true;
      setSaved(value);
      writeSaved(userId, name, value);
    },
    [userId, name]
  );

  return [saved, save];
};

export default useSavedTotals;
