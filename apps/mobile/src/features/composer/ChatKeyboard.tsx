import { createContext, useContext, useId, type ReactNode } from "react";
import { Platform, View } from "react-native";
import { KeyboardGestureArea } from "react-native-keyboard-controller";

export const InputID = createContext<string | undefined>(undefined);

export function useChatInputID() {
  return useContext(InputID);
}

/** The native gesture region joins the feed to its input, including the space occupied by the composer. */
export function ChatKeyboard({ children, composerHeight }: { children: ReactNode; composerHeight: number }) {
  const id = useId();

  // On iOS the scroll view drives interactive dismissal. Registering an offset also installs an
  // invisible inputAccessoryView, so a multiline draft changes the frame reported for the keyboard.
  if (Platform.OS === "ios") return <View style={{ flex: 1 }}>{children}</View>;

  return (
    <InputID.Provider value={id}>
      <KeyboardGestureArea style={{ flex: 1 }} interpolator="ios" textInputNativeID={id} offset={composerHeight}>
        {children}
      </KeyboardGestureArea>
    </InputID.Provider>
  );
}
