import { useRef, useState, type ComponentProps, type ComponentRef } from "react";
import { ScrollView, type View } from "react-native";
import { Viewport, ViewportContext } from "./viewport";

/** A modal can open from a list cell while its own scroll surface is still sliding into the window. */
export function ViewportScrollView({ children, ...props }: ComponentProps<typeof ScrollView>) {
  const inner = useRef<ComponentRef<typeof View>>(null);
  const bounds = useRef({ top: 0, height: 0 });

  const [viewport] = useState(
    () =>
      new Viewport((view, report) => {
        const content = inner.current;

        if (!content) return;
        // Content coordinates stay valid throughout presentation and exclude the fixed header and footer.
        view.measureLayout(content, (_x, y, width, height) => {
          const clip = bounds.current;
          report(width > 0 && height > 0 && clip.height > 0 && y < clip.top + clip.height && y + height > clip.top);
        });
      }),
  );

  return (
    <ViewportContext.Provider value={viewport}>
      <ScrollView
        {...props}
        innerViewRef={inner}
        scrollEventThrottle={64}
        onLayout={(event) => {
          props.onLayout?.(event);
          bounds.current.height = event.nativeEvent.layout.height;
          viewport.refresh();
        }}
        onContentSizeChange={(width, height) => {
          props.onContentSizeChange?.(width, height);
          viewport.refresh();
        }}
        onScroll={(event) => {
          props.onScroll?.(event);
          const { contentOffset, layoutMeasurement } = event.nativeEvent;
          bounds.current = { top: contentOffset.y, height: layoutMeasurement.height };
          viewport.refresh();
        }}
      >
        {children}
      </ScrollView>
    </ViewportContext.Provider>
  );
}
