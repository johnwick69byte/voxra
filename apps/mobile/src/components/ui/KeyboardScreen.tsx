import { ReactNode } from "react";
import { KeyboardAvoidingView, ViewStyle } from "react-native";
import { theme } from "../../theme/tokens";

/**
 * Root of any screen with a text field. The app draws edge to edge, so Android
 * no longer shrinks the window for the keyboard and "padding" is needed there too.
 */
export function KeyboardScreen({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  return (
    <KeyboardAvoidingView
      behavior="padding"
      style={[{ flex: 1, backgroundColor: theme.colors.background }, style]}
    >
      {children}
    </KeyboardAvoidingView>
  );
}
