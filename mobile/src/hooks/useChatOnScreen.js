import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { useSocket } from '../context/SocketProvider';
import { clearChatNotifications } from '../utils/chatNotifications';

/**
 * Tells the server while a group's chat is really on screen (this screen in
 * front, its Chat tab showing, the app open), so a message that arrives then
 * does not also buzz the phone; and takes down that chat's notifications,
 * since their messages are now being read.
 */
const useChatOnScreen = (groupId, active) => {
  const { socket, connected } = useSocket();
  const [inFront, setInFront] = useState(AppState.currentState === 'active');

  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => setInFront(state === 'active'));
    return () => listener.remove();
  }, []);

  const showing = Boolean(groupId && active && inFront);

  useEffect(() => {
    if (showing) clearChatNotifications({ groupId });
  }, [showing, groupId]);

  useEffect(() => {
    if (!showing || !socket || !connected) return undefined;
    socket.emit('chat:open', { groupId });
    return () => {
      socket.emit('chat:close');
    };
  }, [showing, socket, connected, groupId]);
};

export default useChatOnScreen;
