import React, { createContext, useCallback, useContext, useRef } from 'react';
import { View } from 'react-native';

/**
 * Scrolls something that has just opened inside a scroll view (a calendar, the
 * time wheels, a list of people) into sight, so a tap that drops a panel down
 * near the bottom of a sheet visibly does something.
 *
 *   const reveal = useScrollReveal();
 *   <View {...reveal.frameProps}>                   the scroll view's visible box
 *     <ScrollView {...reveal.scrollProps}>
 *       <RevealContext.Provider value={reveal.reveal}>
 *         ...
 *         {open ? <Reveal><PeoplePicker /></Reveal> : null}
 *
 * CalendarPanel, TimeWheel and DurationWheel reveal themselves this way.
 *
 * Only moves the view when the opened part is not already fully in sight; one
 * taller than the box is lined up with its top. Both are measured in the same
 * window, so it works the same inside a Modal and on a screen.
 */
const useScrollReveal = (margin = 16) => {
  const scrollRef = useRef(null);
  const frameRef = useRef(null);
  const offset = useRef(0);

  const onScroll = useCallback((event) => {
    offset.current = event.nativeEvent.contentOffset.y;
  }, []);

  const reveal = useCallback(
    (target) => {
      // A frame later, so the content has grown by what was opened and the
      // scroll view can actually go that far.
      requestAnimationFrame(() => {
        const frame = frameRef.current;
        const scroll = scrollRef.current;
        if (!frame || !scroll || !target?.measureInWindow) return;
        frame.measureInWindow((fx, fy, fw, fh) => {
          target.measureInWindow((tx, ty, tw, th) => {
            if (!fh || !th) return;
            const top = ty - fy;
            const bottom = top + th;
            let by = 0;
            if (th + margin * 2 > fh || top < margin) by = top - margin;
            else if (bottom > fh - margin) by = bottom - fh + margin;
            if (Math.abs(by) < 2) return;
            scroll.scrollTo({ y: Math.max(0, offset.current + by), animated: true });
          });
        });
      });
    },
    [margin]
  );

  return {
    reveal,
    scrollRef,
    scrollProps: { ref: scrollRef, onScroll, scrollEventThrottle: 16 },
    frameProps: { ref: frameRef, collapsable: false },
  };
};

/**
 * The reveal of the sheet or screen around, so a picker deep inside it (a
 * calendar, the time wheels) can ask to be shown without being handed it.
 * FormSheet and NewTaskSheet provide it; with no provider nothing scrolls.
 *
 *   <RevealContext.Provider value={reveal.reveal}>…</RevealContext.Provider>
 */
export const RevealContext = createContext(null);

/**
 * Wraps a part that opens; once it has been laid out it asks to be scrolled
 * into sight. Mount it with the part (or give it a `key` that changes when
 * what it holds changes), so each opening asks once. Without a `reveal` prop
 * it uses the one from RevealContext.
 */
export const Reveal = ({ reveal: given, children, style }) => {
  const around = useContext(RevealContext);
  const reveal = given ?? around;
  const ref = useRef(null);
  const asked = useRef(false);
  return (
    <View
      ref={ref}
      collapsable={false}
      style={style}
      onLayout={() => {
        if (asked.current || !reveal) return;
        asked.current = true;
        reveal(ref.current);
      }}
    >
      {children}
    </View>
  );
};

export default useScrollReveal;
