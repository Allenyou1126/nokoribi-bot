# 毛毛图库分页

状态：设计已确认（画板 `artboard/furry-image-pagination`，fi-directions 选择 **A · 图集底部页码条**，2026-12-04T08:32Z）；已实现并验证。

## 目标

打开 `/furry-image` 时只加载一页图片；翻页只请求目标页。服务端不再在详情里返回全量 `images`。

成功标准：

- 打开页面只有 1 次图片分页请求，图片文件不超过一页（24 张）；离屏 tile 不提前拉取。
- `GET /furries/:id` 返回 `imageCount`，不带 `images`。
- `GET /furries/:id/images?page=&pageSize=` 返回 `{ images, page, pageSize, total, totalPages }`。
- 1280 / 390、浅色 / 深色下分页条与画板 A 一致；首末页禁用、翻页回到图集顶部、删空末页回退、上传后跳末页都正确。
- `pnpm typecheck`、`pnpm lint`、`pnpm build` 通过。

## 已确认的界面决定

- **A**：图集底部页码条。左侧「第 N / M 页 · 起–止 / 总数」，右侧「‹ 上一页 01 02 03 04 下一页 ›」；`totalPages > 1` 才显示。
- 每页 24 张，固定；不做页大小选择器。
- 上传入口从网格第一格移到图集头右侧「添加图片」按钮。原因：24 张 + 上传瓦片 = 25 格，3 列网格最后一排永远只剩一格；移到头部后每页正好排满。
- **保留拖放上传**：整块图集仍是拖放区，拖入文件时显示提示层并走同一上传流程；上传按钮只负责打开文件选择器。
- 图集头右侧显示总张数 `87 IMAGES`（与现有 `N IMAGES` 文案一致），当前范围由分页条承担。
- 图集头在 390 下可换行：标题与右侧工具不互相挤压。
- 载入页时显示 24 格骨架并禁用翻页；请求失败保留上一页内容，图集头顶部给重试；末页不足 24 张正常显示。
- 删除后当前页为空且 page>1 时退一页；上传成功后跳到包含新图片的最后一页。
- 翻页后滚动回图集顶部（尊重 `prefers-reduced-motion`）。

## API

```
GET /api/furry-image/furries/1
{ "id": 1, "name": "俊杰", "aliases": [], "imageCount": 87 }

GET /api/furry-image/furries/1/images?page=2&pageSize=24
{
  "images": [ { "id": 25, "furryId": 1, "path": "...", "url": "..." } ],
  "page": 2, "pageSize": 24, "total": 87, "totalPages": 4
}
```

- `page` 默认 1，`pageSize` 默认 24、上限 100；非整数或越界参数 400。
- 越界 `page` 夹到最后一页；空集合 `page=1`、`totalPages=0`；毛毛不存在 404。
- 图片响应头 `Cache-Control: private, max-age=31536000, immutable`（id 永不复用）。
- 无数据库 schema / 迁移变更；Bot 随机图片路径不变。

## 客户端

- `FurryImagePage` 维护 `galleryPage` / `gallery` / `galleryState` / `galleryError` / `galleryVersion`；effect 监听 `selectedId`、`galleryPage`、`galleryVersion`，AbortController 取消过期请求。
- 切毛毛、新建、搜索换选中 → 第 1 页。
- `AuthedImage` 用 IntersectionObserver（rootMargin 300px）进入视口才 fetch；离屏保持骨架；预览弹窗在视口内立即加载。
- 目录列表仍全量（纯元数据）；不做 URL 页码状态；不生成缩略图。

## 验证

- API-only 验证服务（临时 SQLite + 临时 token，未启动 Bot）：
    - 详情返回 `{ id, name, aliases, imageCount }`，无 `images`。
    - `pageSize=2` 的第 1 页返回 2 张、第 25 页返回 1 张；`page=99` 夹到第 25 页。
    - 非法 `page` / `pageSize` 返回 400，毛毛不存在返回 404。
    - 图片响应头为 `private, max-age=31536000, immutable`。
- 浏览器（真实构建，1280 / 402，浅 / 深色）：
    - 打开页面只有 `page=1&pageSize=24` 一次列表请求；离屏 tile 不拉图，滚动后也只请求当前页编号。
    - 第 2 页范围 `25–48 / 50`，第 3 页仅 `#50` 且下一页禁用。
    - 删除末页唯一图片后退回第 2 页（`25–48 / 48`）。
    - 文件选择上传后跳到末页并显示新图；拖放上传显示提示层、成功新增图片。
    - 402 宽无横向溢出，图集头标题不被挤压，分页条换行；深色走 token。
- 画板 `verify` 页记录设计 A vs 实际截图（1280 浅色、402、1280 深色），Check clean。
- README 更新；conventional commit。
