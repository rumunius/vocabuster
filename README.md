# Vocabuster

英语词汇测试刷题器静态网站。题库数据不写死在页面里，进入页面后上传 `data/final.json` 才会开始刷题；上传的 JSON 原文、答题记录、收藏和设置会保存到浏览器 `localStorage`。

## 目录

- `index.html`：静态单页入口
- `assets/`：页面脚本、样式和站点标识
- `raw_data/`：原始题目 JSON
- `scripts/build-final.mjs`：合并、去重、裁剪字段、补充分类和选项汉译
- `data/final.json`：网站使用的最终题库数据源

## 数据生成

```bash
node scripts/build-final.mjs
```

当前生成结果：

- 题目总数：180
- 构词与词性：46
- 短语与搭配：76
- 近义词：57
- 其他：1

## 使用

直接用浏览器打开 `index.html`，上传 `data/final.json`。
