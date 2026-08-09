import {
  ConversationActionCandidateSchema,
  type ConversationActionCandidate,
} from "../../../shared/contracts/conversation";

const OBJECT_ALIASES: Record<string, string> = {
  箱子: "movable_box",
  柜子: "cabinet",
  柜体: "cabinet",
  机构: "mechanism",
  机关: "mechanism",
  纸条: "paper_note",
  戒指: "small_ring",
};
const objectKey = (value: string) => OBJECT_ALIASES[value.trim()] ?? value.trim();
const coordinateMatch = (text: string, expression: RegExp) => {
  const match = expression.exec(text);
  if (!match) return null;
  return { xMeters: Number(match[1]), yMeters: Number(match[2]) };
};

export type DeterministicCommandResult =
  | { kind: "matched"; candidate: ConversationActionCandidate }
  | { kind: "disabled"; actionKey: string }
  | { kind: "unrecognized" };

export const parseDeterministicCommand = (content: string): DeterministicCommandResult => {
  const text = content.trim();
  if (/^(?:\/?jump\b|跳(?:到)?)/iu.test(text)) return { kind: "disabled", actionKey: "jump" };

  const walk = coordinateMatch(text, /^(?:\/walk|走到)\s*(-?\d+(?:\.\d+)?)\s*[,，\s]\s*(-?\d+(?:\.\d+)?)\s*$/iu);
  if (walk) return { kind: "matched", candidate: { actionKey: "walk_to", arguments: walk } };
  const run = coordinateMatch(text, /^(?:\/run|跑到)\s*(-?\d+(?:\.\d+)?)\s*[,，\s]\s*(-?\d+(?:\.\d+)?)\s*$/iu);
  if (run) return { kind: "matched", candidate: { actionKey: "run_to", arguments: run } };

  const slashPutOrCarry = /^\/(put|carry|drag)\s+(\S+)\s+(-?\d+(?:\.\d+)?)\s*[,，\s]\s*(-?\d+(?:\.\d+)?)\s*$/iu.exec(text);
  const chinesePutOrCarry = /^(?:把)?(.+?)(放到|搬到|拖到)\s*(-?\d+(?:\.\d+)?)\s*[,，\s]\s*(-?\d+(?:\.\d+)?)\s*$/u.exec(text);
  if (slashPutOrCarry || chinesePutOrCarry) {
    const actionKey = (slashPutOrCarry?.[1] === "put" || chinesePutOrCarry?.[2] === "放到") ? "put_down" : "move_object_to";
    const key = objectKey(slashPutOrCarry?.[2] ?? chinesePutOrCarry?.[1] ?? "");
    return {
      kind: "matched",
      candidate: ConversationActionCandidateSchema.parse({
        actionKey,
        arguments: {
          objectKey: key,
          xMeters: Number(slashPutOrCarry?.[3] ?? chinesePutOrCarry?.[3]),
          yMeters: Number(slashPutOrCarry?.[4] ?? chinesePutOrCarry?.[4]),
        },
      }),
    };
  }

  const objectAction = /^(?:\/(face|look|pick|open|close|search|manipulate)\s+(.+)|(?:朝向|看向|观察|拿起|打开|展开|关闭|折起|搜索|操作)(.+))$/iu.exec(text);
  if (objectAction) {
    const verb = (objectAction[1] ?? text.match(/^(朝向|看向|观察|拿起|打开|展开|关闭|折起|搜索|操作)/u)?.[1]) ?? "";
    const actionKey = ({
      face: "face_to", 朝向: "face_to",
      look: "look_at", 看向: "look_at", 观察: "look_at",
      pick: "pick_up", 拿起: "pick_up",
      open: "open_entity", 打开: "open_entity", 展开: "open_entity",
      close: "close_entity", 关闭: "close_entity", 折起: "close_entity",
      search: "search_container", 搜索: "search_container",
      manipulate: "manipulate_mechanism", 操作: "manipulate_mechanism",
    } as Record<string, ConversationActionCandidate["actionKey"]>)[verb];
    const rawObject = objectAction[2] ?? objectAction[3] ?? "";
    if (actionKey) return {
      kind: "matched",
      candidate: ConversationActionCandidateSchema.parse({ actionKey, arguments: { objectKey: objectKey(rawObject) } }),
    };
  }

  const wait = /^(?:\/wait|等待)\s*(\d+(?:\.\d+)?)\s*(?:秒)?$/iu.exec(text);
  if (wait) return {
    kind: "matched",
    candidate: { actionKey: "wait_for", arguments: { durationWorldSeconds: Number(wait[1]) } },
  };
  const stop = /^(?:\/stop|停止)\s+([0-9a-f-]{36})$/iu.exec(text);
  if (stop) return { kind: "matched", candidate: ConversationActionCandidateSchema.parse({ actionKey: "stop_action", arguments: { actionId: stop[1] } }) };
  return { kind: "unrecognized" };
};
