<script setup lang="ts">
import { computed, onMounted, ref } from "vue";

import type { BootstrapDevelopmentLifeRequest } from "../../../../shared/contracts/life";
import type { DeveloperCharacterInput } from "../../../../shared/contracts/character";
import CharacterHealthTable from "../../health/components/CharacterHealthTable.vue";
import { createCharacterDraft } from "../characterDraft";
import CharacterDevelopmentForm from "../components/CharacterDevelopmentForm.vue";
import { useDeveloperStore } from "../stores/developerStore";

const store = useDeveloperStore();
const selectedLifeId = ref("");
type DeveloperLifeDraft = {
  lifeName: string;
  characters: [
    DeveloperCharacterInput & { controlMode: "player_direct" },
    DeveloperCharacterInput & { controlMode: "autonomous" },
  ];
};
const form = ref<DeveloperLifeDraft | null>(null);
const worldTimeLabel = computed(() => store.runtime
  ? new Date(store.runtime.clock.worldTime).toLocaleString("zh-CN", { hour12: false })
  : "—");

const initializeForm = () => {
  if (!store.catalogs) return;
  form.value = {
    lifeName: "新的人生",
    characters: [
      createCharacterDraft(store.catalogs, "player_direct"),
      createCharacterDraft(store.catalogs, "autonomous"),
    ],
  };
};

const createLife = async () => {
  if (!form.value) return;
  await store.bootstrapLife(form.value as BootstrapDevelopmentLifeRequest);
  selectedLifeId.value = store.snapshot?.life.id ?? selectedLifeId.value;
};

const loadLife = async () => {
  if (selectedLifeId.value) await store.loadLife(selectedLifeId.value);
};

onMounted(async () => {
  await store.initialize();
  initializeForm();
  selectedLifeId.value = store.snapshot?.life.id ?? store.lives[0]?.id ?? "";
});
</script>

<template>
  <main class="admin-shell">
    <header class="admin-header">
      <div>
        <p>ONE LIFE · WEB ADMIN</p>
        <h1>开发与运营后台</h1>
        <span>正式玩家世界已迁移到 Godot；这里仅管理服务端存档、角色和模型配置。</span>
      </div>
      <nav aria-label="后台导航">
        <RouterLink to="/">地图预览</RouterLink>
        <RouterLink to="/native">原生客户端</RouterLink>
        <RouterLink to="/developer/models">模型配置</RouterLink>
      </nav>
    </header>

    <p v-if="store.error" class="notice error">{{ store.error }}</p>
    <p v-else-if="store.busy" class="notice">正在读取服务端正式数据…</p>

    <section class="admin-grid">
      <article class="panel">
        <h2>存档</h2>
        <label>
          已有人生
          <select v-model="selectedLifeId">
            <option value="" disabled>选择存档</option>
            <option v-for="life in store.lives" :key="life.id" :value="life.id">
              {{ life.name }} · {{ life.status }}
            </option>
          </select>
        </label>
        <button type="button" :disabled="!selectedLifeId || store.busy" @click="loadLife">读取服务端快照</button>
        <dl v-if="store.snapshot" class="facts">
          <div><dt>人生</dt><dd>{{ store.snapshot.life.name }}</dd></div>
          <div><dt>世界时间</dt><dd>{{ worldTimeLabel }}</dd></div>
          <div><dt>房间模板</dt><dd>{{ store.snapshot.room.templateKey }}</dd></div>
          <div><dt>人物</dt><dd>{{ store.snapshot.characters.length }}</dd></div>
          <div><dt>场景物件</dt><dd>{{ store.snapshot.scene.objects.length }}</dd></div>
        </dl>
      </article>

      <article class="panel wide">
        <h2>当前人物</h2>
        <p v-if="!store.snapshot" class="empty">选择存档后查看。</p>
        <div v-else class="character-grid">
          <section v-for="character in store.snapshot.characters" :key="character.identity.id" class="character-card">
            <header>
              <h3>{{ character.identity.name }}</h3>
              <span>{{ character.control.controlMode === "player_direct" ? "玩家控制" : "自主角色" }}</span>
            </header>
            <p>{{ character.identity.sexAtBirth }} · {{ character.spatial.xMeters.toFixed(2) }}, {{ character.spatial.yMeters.toFixed(2) }}</p>
            <CharacterHealthTable
              v-if="store.catalogs"
              :character="character"
              :body-part-catalog="store.catalogs.bodyParts"
            />
          </section>
        </div>
      </article>

      <article class="panel wide">
        <h2>创建开发存档</h2>
        <label v-if="form">
          人生名称
          <input v-model.trim="form.lifeName" required maxlength="120" />
        </label>
        <div v-if="form && store.catalogs" class="character-grid">
          <CharacterDevelopmentForm title="玩家人物" :draft="form.characters[0]" :catalogs="store.catalogs" />
          <CharacterDevelopmentForm title="自主角色" :draft="form.characters[1]" :catalogs="store.catalogs" />
        </div>
        <button type="button" :disabled="!form || store.busy" @click="createLife">创建并写入 PostgreSQL</button>
      </article>
    </section>
  </main>
</template>

<style scoped>
.admin-shell { min-height: 100vh; padding: 28px; color: #303630; background: #e7e7dc; }
.admin-header { display: flex; align-items: end; justify-content: space-between; gap: 24px; max-width: 1280px; margin: 0 auto 22px; }
.admin-header p { margin: 0 0 6px; color: #6f776b; font-size: 11px; letter-spacing: .12em; }
.admin-header h1 { margin: 0; font-size: 27px; font-weight: 600; }
.admin-header span { display: block; margin-top: 8px; color: #6a7168; font-size: 13px; }
nav { display: flex; gap: 8px; }
nav a, button { padding: 9px 12px; border: 1px solid #b8beb1; border-radius: 7px; color: #455045; background: #f5f4eb; text-decoration: none; }
button { cursor: pointer; }
button:disabled { cursor: not-allowed; opacity: .5; }
.notice { max-width: 1280px; margin: 0 auto 16px; padding: 10px 12px; border-radius: 7px; background: #f5f4eb; }
.notice.error { color: #87483c; background: #f5e6df; }
.admin-grid { display: grid; grid-template-columns: minmax(260px, .7fr) minmax(0, 1.3fr); gap: 16px; max-width: 1280px; margin: auto; }
.panel { min-width: 0; padding: 20px; border: 1px solid #c4c8bc; border-radius: 10px; background: #f5f4eb; box-shadow: 0 12px 28px rgb(54 63 52 / 7%); }
.panel.wide { grid-column: 2; }
.panel h2 { margin: 0 0 16px; font-size: 17px; }
label { display: grid; gap: 6px; margin-bottom: 10px; color: #646c62; font-size: 12px; }
select, input { min-height: 38px; padding: 7px; border: 1px solid #bbc1b4; border-radius: 6px; background: #fffef7; }
.facts { display: grid; gap: 8px; margin: 18px 0 0; }
.facts div { display: grid; grid-template-columns: 78px 1fr; gap: 10px; }
dt { color: #777e73; }
dd { margin: 0; overflow-wrap: anywhere; }
.character-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.character-card { min-width: 0; padding: 14px; border: 1px solid #d2d5ca; border-radius: 8px; background: #eeeee4; }
.character-card header { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; }
.character-card h3 { margin: 0; font-size: 16px; }
.character-card header span, .character-card > p, .empty { color: #747b70; font-size: 12px; }
@media (max-width: 860px) {
  .admin-header { align-items: start; flex-direction: column; }
  .admin-grid { grid-template-columns: 1fr; }
  .panel.wide { grid-column: auto; }
  .character-grid { grid-template-columns: 1fr; }
}
</style>
