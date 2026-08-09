import { describe, expect, it, vi } from "vitest";

import { PlayerClientService } from "../../../../../server/application/player/playerClientService";

describe("PlayerClientService 世界倍率", () => {
  it("玩家选择倍率时退出旧存档的交互自动暂停，只保留 0 倍速和空格暂停", async () => {
    const setClockOptions = vi.fn().mockResolvedValue(undefined);
    const service = Object.create(PlayerClientService.prototype) as {
      assertOwnedLife: (lifeId: string) => Promise<void>;
      runtime: { setClockOptions: typeof setClockOptions };
      execute: PlayerClientService["execute"];
    };
    service.assertOwnedLife = vi.fn().mockResolvedValue(undefined);
    service.runtime = { setClockOptions };

    await service.execute("00000000-0000-4000-8000-000000000001", {
      protocolVersion: 14,
      commandId: "00000000-0000-4000-8000-000000000002",
      type: "set_time_scale",
      selectedTimeScale: 2,
    });

    expect(setClockOptions).toHaveBeenCalledWith("00000000-0000-4000-8000-000000000001", {
      selectedTimeScale: 2,
      autoPauseDuringInteraction: false,
    });
  });

  it("把角色级停止和脱离卡点命令分别交给唯一运行时与移动服务", async () => {
    const stopActionsForActor = vi.fn().mockResolvedValue([]);
    const recoverPosition = vi.fn().mockResolvedValue({});
    const service = Object.create(PlayerClientService.prototype) as {
      assertOwnedLife: (lifeId: string) => Promise<void>;
      runtime: { stopActionsForActor: typeof stopActionsForActor };
      movement: { recoverPosition: typeof recoverPosition };
      execute: PlayerClientService["execute"];
    };
    service.assertOwnedLife = vi.fn().mockResolvedValue(undefined);
    service.runtime = { stopActionsForActor };
    service.movement = { recoverPosition };
    const lifeId = "00000000-0000-4000-8000-000000000001";
    const actorId = "00000000-0000-4000-8000-000000000003";

    await service.execute(lifeId, {
      protocolVersion: 14,
      commandId: "00000000-0000-4000-8000-000000000004",
      type: "stop_character_actions",
      actorId,
    });
    await service.execute(lifeId, {
      protocolVersion: 14,
      commandId: "00000000-0000-4000-8000-000000000005",
      type: "recover_character",
      actorId,
    });

    expect(stopActionsForActor).toHaveBeenCalledWith(lifeId, actorId);
    expect(recoverPosition).toHaveBeenCalledWith(lifeId, actorId);
  });
});
