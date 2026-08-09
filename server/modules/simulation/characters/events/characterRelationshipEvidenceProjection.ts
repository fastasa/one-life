import type { CharacterEventOutcomeKey, CharacterEventRecord } from "../../../../../shared/contracts/characterEvent";
import type { WorldEventConnectionCandidate } from "../repositories/worldEventRepository";

export type CharacterRelationshipEvidenceDraft = {
  firstCharacterId: string;
  secondCharacterId: string;
  evidenceKind: "possible_shared_activity" | "shared_possession_history" | "established_shared_event" | "ownership_transfer";
  certainty: "possible" | "established";
  strength: number;
  firstEventId: string;
  secondEventId: string;
};

const possessionOutcomeByAction: Readonly<Record<string, readonly CharacterEventOutcomeKey[]>> = {
  "object.buy": ["acquired"],
  "object.sell": ["exchanged"],
  "object.trade": ["exchanged"],
  "object.borrow": ["acquired"],
  "object.lend": ["delivered"],
  "object.give": ["delivered"],
  "object.receive": ["acquired"],
  "object.return": ["returned"],
  "object.protect": ["protected", "prevented_loss"],
  "object.lose": ["lost"],
  "object.recover": ["recovered", "retrieved", "acquired"],
};

const transferActions = new Set([
  "object.buy",
  "object.sell",
  "object.trade",
  "object.borrow",
  "object.lend",
  "object.give",
  "object.receive",
  "object.return",
]);

const isPossessionEvidence = (event: CharacterEventRecord) =>
  possessionOutcomeByAction[event.skeleton.actionRootKey]?.includes(event.skeleton.outcomeKey) ?? false;

const deduplicate = (drafts: CharacterRelationshipEvidenceDraft[]) => {
  const unique = new Map<string, CharacterRelationshipEvidenceDraft>();
  for (const draft of drafts) {
    const pair = [draft.firstCharacterId, draft.secondCharacterId].sort().join("|");
    const events = [draft.firstEventId, draft.secondEventId].sort().join("|");
    unique.set(`${pair}|${draft.evidenceKind}|${events}`, draft);
  }
  return [...unique.values()];
};

/**
 * 同一正式事件是已确立事实；不同事件只因物件和时间相交时，只能生成待核实的弱线索。
 * 交易失败或作罢也不会被投影成持有史。
 */
export const projectCharacterRelationshipEvidence = (input: {
  event: CharacterEventRecord;
  connections: readonly WorldEventConnectionCandidate[];
}): CharacterRelationshipEvidenceDraft[] => {
  const drafts: CharacterRelationshipEvidenceDraft[] = [];
  const event = input.event;

  for (const participant of event.skeleton.participantReferences) {
    if (participant.characterId === event.subjectCharacterId) continue;
    drafts.push({
      firstCharacterId: event.subjectCharacterId,
      secondCharacterId: participant.characterId,
      evidenceKind: "established_shared_event",
      certainty: "established",
      strength: 50,
      firstEventId: event.id,
      secondEventId: event.id,
    });
    if (transferActions.has(event.skeleton.actionRootKey) && isPossessionEvidence(event)) {
      drafts.push({
        firstCharacterId: event.subjectCharacterId,
        secondCharacterId: participant.characterId,
        evidenceKind: "ownership_transfer",
        certainty: "established",
        strength: 75,
        firstEventId: event.id,
        secondEventId: event.id,
      });
    }
  }

  for (const connection of input.connections) {
    for (const otherCharacterId of connection.characterIds) {
      if (otherCharacterId === event.subjectCharacterId) continue;
      if (connection.temporalOverlap
        && connection.event.skeleton.actionRootKey === event.skeleton.actionRootKey) {
        drafts.push({
          firstCharacterId: event.subjectCharacterId,
          secondCharacterId: otherCharacterId,
          evidenceKind: "possible_shared_activity",
          certainty: "possible",
          strength: 20,
          firstEventId: event.id,
          secondEventId: connection.event.id,
        });
      }
      if (isPossessionEvidence(event) && isPossessionEvidence(connection.event)) {
        drafts.push({
          firstCharacterId: event.subjectCharacterId,
          secondCharacterId: otherCharacterId,
          evidenceKind: "shared_possession_history",
          certainty: "possible",
          strength: 10,
          firstEventId: event.id,
          secondEventId: connection.event.id,
        });
      }
    }
  }

  return deduplicate(drafts);
};
