import { Linking } from "react-native";
import Toast from "react-native-toast-message";
import { Ionicons } from "@expo/vector-icons";
import { ListRow } from "./ui";
import { SUPPORT_NUMBERS } from "../constants/support";
import { theme } from "../theme/tokens";

/** One row per customer care number. Tapping opens the phone's dialer. */
export function SupportNumbers() {
  return (
    <>
      {SUPPORT_NUMBERS.map((number) => {
        const shown = `+91 ${number.slice(0, 5)} ${number.slice(5)}`;
        return (
          <ListRow
            key={number}
            left={<Ionicons name="call" size={20} color={theme.colors.brandLight} />}
            title={shown}
            accessibilityLabel={`Call customer care on ${shown}`}
            onPress={() =>
              Linking.openURL(`tel:+91${number}`).catch(() =>
                Toast.show({ type: "error", text1: "Could not open the dialer", text2: `Please call ${shown}` })
              )
            }
          />
        );
      })}
    </>
  );
}
