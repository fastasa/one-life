import type { WorldHistoryTarget } from "../../../shared/contracts/worldEvent";
import type { DatabaseSession } from "../../infrastructure/db/client";

/**
 * 当前产品规则是“点击即可看基础经历”，因此 basic 没有技能、工具或知识门槛。
 * 门禁集中在这里；以后增加 investigate/forensic 时只增加模式和正式资格读取，
 * 不修改事件账本，也不在 UI 里猜测权限。
 */
export class WorldHistoryAccessPolicy {
  public constructor(private readonly database: DatabaseSession) {}

  public async authorizeBasic(input: {
    lifeId: string;
    observerCharacterId: string;
    target: WorldHistoryTarget;
  }) {
    void this.database;
    void input;
    return {
      mode: "basic" as const,
      granted: true as const,
      requirements: [],
    };
  }
}
