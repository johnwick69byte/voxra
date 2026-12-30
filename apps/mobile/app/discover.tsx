import { useRouter } from "expo-router";
import { Discover } from "../src/components/discover/Discover";

/** Creators reach the list from their home. Fans have it as a tab. */
export default function DiscoverScreen() {
  const router = useRouter();
  return <Discover onBack={() => router.back()} />;
}
