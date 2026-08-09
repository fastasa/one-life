<template>
  <main class="handoff-shell">
    <section>
      <p>ONE LIFE · NATIVE CLIENT</p>
      <h1>正式玩家端已迁移到 Godot</h1>
      <span>Windows 原生客户端负责正式游玩；网页地图保留为读取同一服务端快照的本地开发预览。</span>
      <div class="actions">
        <RouterLink to="/">打开地图预览</RouterLink>
        <RouterLink to="/developer">进入开发后台</RouterLink>
        <RouterLink to="/developer/models">模型配置</RouterLink>
      </div>
      <small>当前构建由项目发布流程分发，不在网页中内嵌开发令牌或模型密钥。</small>
    </section>
  </main>
</template>

<style scoped>
.handoff-shell { display: grid; min-height: 100vh; padding: 28px; place-items: center; color: #edf0e6; background: radial-gradient(circle at 50% 35%, #596451, #252d27 64%); }
section { width: min(680px, 100%); padding: 38px; border: 1px solid rgb(235 239 225 / 18%); border-radius: 16px; background: rgb(30 37 31 / 68%); box-shadow: 0 24px 70px rgb(0 0 0 / 28%); }
p { margin: 0 0 12px; color: #bfc9af; font-size: 11px; letter-spacing: .16em; }
h1 { margin: 0; font-size: clamp(28px, 5vw, 46px); font-weight: 600; }
span { display: block; margin-top: 16px; color: #cbd1c4; line-height: 1.8; }
.actions { display: flex; gap: 10px; margin: 28px 0 18px; }
a { padding: 10px 14px; border: 1px solid #9eaa91; border-radius: 8px; color: #f3f5ee; background: #68755e; text-decoration: none; }
small { color: #9fa99a; line-height: 1.6; }
</style>
