import { Text } from "@fluentui/react-components";
import type { Review } from "@problem/shared";
import { Composer } from "../../features/conversation/Composer.tsx";
import { Conversation } from "../../features/conversation/Conversation.tsx";
import { useConversation } from "../../features/conversation/queries.ts";
import { usePendingApprovals, useReviewStatus } from "../../features/conversation/store.ts";

/** The Conversation tab: transcript plus composer. Keyed by review, so drafts and scroll reset. */
export function ConversationTab({
  review,
  autoFocus,
  onFocused,
}: {
  review: Review;
  autoFocus: boolean;
  onFocused: () => void;
}) {
  const status = useReviewStatus(review);
  const { entries, live, error, isLoading } = useConversation(review.id);
  const approvals = usePendingApprovals(review.id);
  return (
    <>
      {error ? (
        <Text role="alert">Could not load the conversation: {error.message}</Text>
      ) : (
        <Conversation
          entries={entries}
          live={live}
          status={status}
          loading={isLoading}
          approvals={approvals}
        />
      )}
      <Composer review={review} status={status} autoFocus={autoFocus} onFocused={onFocused} />
    </>
  );
}
