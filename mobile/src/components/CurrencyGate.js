import { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { updateMeRequest } from '../api/auth.api';
import { getCurrency, loadCurrency, applyAccountCurrency, setCurrencyChosenHandler } from '../utils/currency';

// Holds the app back for the moment it takes to read the person's currency
// (Profile > Currency), so no screen draws an amount in the wrong one. Also
// keeps the choice on their account: a phone that never picked one takes the
// account's, and a new pick is saved there (pushes and Tell Daizo use it).
const CurrencyGate = ({ children }) => {
  const [ready, setReady] = useState(false);
  const { user } = useAuth();

  useEffect(() => {
    loadCurrency().finally(() => setReady(true));
    setCurrencyChosenHandler((code) => {
      updateMeRequest({ currency: code }).catch(() => {});
    });
    return () => setCurrencyChosenHandler(null);
  }, []);

  useEffect(() => {
    if (!ready || !user) return;
    if (user.currency) {
      applyAccountCurrency(user.currency);
    } else {
      // The account has none yet: give it the one this phone shows.
      updateMeRequest({ currency: getCurrency().code }).catch(() => {});
    }
  }, [ready, user?._id, user?.currency]);

  return ready ? children : null;
};

export default CurrencyGate;
