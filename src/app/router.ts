import { createRouter, createWebHistory } from "vue-router";

import WorkbenchPage from "../features/developer/pages/WorkbenchPage.vue";
import ModelSettingsPage from "../features/model-runtime/pages/ModelSettingsPage.vue";
import NativeClientPage from "../features/player-handoff/pages/NativeClientPage.vue";
import WebWorldPage from "../features/world/pages/WebWorldPage.vue";

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: "/",
      name: "world",
      component: WebWorldPage,
    },
    {
      path: "/native",
      name: "native-client",
      component: NativeClientPage,
    },
    {
      path: "/developer",
      name: "workbench",
      component: WorkbenchPage,
    },
    {
      path: "/developer/models",
      name: "model-settings",
      component: ModelSettingsPage,
    },
  ],
});
