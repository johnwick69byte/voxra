import { CreatorHome } from "../../src/components/creator/CreatorHome";
import { Discover } from "../../src/components/discover/Discover";
import { useAuthStore } from "../../src/store/authStore";

export default function BrowseScreen() {
  const isCreator = useAuthStore((s) => s.user?.user_type === "creator");
  return isCreator ? <CreatorHome /> : <Discover />;
}
