import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { StreamVideo, StreamVideoClient } from '@stream-io/video-react-native-sdk';
import { useAuth } from './AuthContext';
import { useSocket } from './SocketProvider';
import { streamTokenRequest } from '../api/stream.api';

// Connects the logged-in user to Stream (video calling) and exposes the
// client app-wide. If the connection fails the rest of the app keeps
// working — only the call screens are affected.
const StreamClientContext = createContext({ client: null, error: null });

// StreamVideo cannot be rendered without a client, and it wraps the
// navigator: putting it there only once the real client exists starts every
// screen under it again at that moment (the splash, then Home, and whatever
// was being typed is gone). That went unnoticed while the client always
// arrived within a second of start-up. It can now arrive whenever the server
// is reached again, so StreamVideo is in place from sign-in and holds this
// client until the real one exists. It has no user, so it never connects:
// looking up the nearest Stream region, as every client does when it is
// made, is all it ever sends.
let standIn = null;
const standInClient = () => {
  if (!standIn) standIn = new StreamVideoClient({ apiKey: 'none' });
  return standIn;
};

export const StreamVideoProvider = ({ children }) => {
  const { user } = useAuth();
  const userId = user?._id;
  const { connected: socketConnected } = useSocket();

  const [client, setClient] = useState(null);
  const [error, setError] = useState(null);
  // Asks for the client again, for whoever is signed in. Does nothing once
  // they have one.
  const retry = useRef(null);

  useEffect(() => {
    if (!userId) return undefined;

    let cancelled = false;
    let connected;
    let asking = false;
    let askAgain = false;

    const connect = async () => {
      if (cancelled || connected) return;
      // One request at a time. If the socket connects while one is out, that
      // one may have left before the server could be reached and be about to
      // time out, so it is followed by another should it fail.
      if (asking) {
        askAgain = true;
        return;
      }
      asking = true;
      askAgain = false;
      try {
        const { apiKey, token, user: streamUser } = await streamTokenRequest();
        if (cancelled) return;
        connected = StreamVideoClient.getOrCreateInstance({
          apiKey,
          user: { id: streamUser.id, name: streamUser.name },
          token,
          // Called by the SDK whenever the token expires.
          tokenProvider: async () => (await streamTokenRequest()).token,
        });
        setClient(connected);
        setError(null);
      } catch (err) {
        if (!cancelled) setError(err);
      } finally {
        asking = false;
      }
      if (askAgain) connect();
    };

    connect();
    retry.current = connect;

    return () => {
      cancelled = true;
      retry.current = null;
      setClient(null);
      setError(null);
      connected?.disconnectUser().catch(() => {});
    };
  }, [userId]);

  // The app can be opened with no connection (see AuthContext). The request
  // above then fails, and with nothing to make it again calls stayed dead
  // until the app was restarted. The socket connecting is the app's own sign
  // that the server can be reached, so that is when it is made again: once per
  // connection, and never on a timer, because a server whose Stream keys are
  // wrong refuses every one. It is kept out of the effect above, whose
  // clean-up would end a working client each time the socket dropped.
  useEffect(() => {
    if (socketConnected) retry.current?.();
  }, [socketConnected]);

  const value = useMemo(() => ({ client, error }), [client, error]);

  return (
    <StreamClientContext.Provider value={value}>
      {userId ? (
        <StreamVideo client={client ?? standInClient()}>{children}</StreamVideo>
      ) : (
        children
      )}
    </StreamClientContext.Provider>
  );
};

export const useStreamClient = () => useContext(StreamClientContext);
