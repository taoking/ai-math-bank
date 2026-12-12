# agent 调度日志

| 日期 | 角色 | 执行者 | 任务 | 结果 |
|---|---|---|---|---|
| 2026-12-10 | frontend-dev | claude | T001 原型：视觉规范 + 主框架 + 题库列表 | 已交回 a49c079 |
| 2026-12-10 | reviewer | claude | T001 第 1 轮评审 | CHANGES_REQUESTED（必须 2，建议 6）→ 退回 frontend-dev |
| 2026-12-10 | reviewer | claude | T001 第 2 轮评审 | CHANGES_REQUESTED（必须 1：mountQuestion 不渲染配图）→ 退回 |
| 2026-12-10 | reviewer | claude | T001 第 3 轮评审 | PASS（必须 0）|
| 2026-12-10 | 统筹 | claude | T001 验收合并 | squash 合入 main（开发 3 次提交、评审 3 轮）|
| 2026-12-10 | frontend-dev | claude | T002 原型：详情、编辑器、待审核 | 进行中 |
| 2026-12-10 | frontend-dev | codex | T003 原型：导入、组卷、导出、记录、分类、设置 | 进行中 |
| 2026-12-10 | frontend-dev | codex | T003 交回 | 7 页完成；沙箱 .git 只读未能提交，统筹者代提交 dfbaadf；脚本改为自动代提交 |
| 2026-12-10 | frontend-dev | claude | T002 交回 a38e25d | 3 页完成 |
| 2026-12-10 | reviewer | claude | T003 第 1 轮评审 | 进行中 |
| 2026-12-10 | reviewer | claude | T003 第 1 轮评审 | CHANGES_REQUESTED（必须 1，建议 7，疑问 3 由统筹者定）→ 退回 Codex 第 2 轮 |
| 2026-12-10 | reviewer | claude | T002 第 1 轮评审 | 进行中 |
| 2026-12-10 | reviewer | claude | T002 第 1 轮评审 | CHANGES_REQUESTED（必须 1：通过时静默采纳 AI 建议）→ 退回 |
| 2026-12-10 | frontend-dev | codex | T003 第 2 轮修改 17e4eee | 脚本自动代提交成功 |
| 2026-12-10 | reviewer | claude | T003 第 2 轮评审 | 进行中 |
| 2026-12-10 | reviewer | claude | T003 第 2、3 轮评审 | 第 2 轮必须 1（plan.md，统筹者删除）；第 3 轮 PASS |
| 2026-12-10 | 统筹 | claude | T003 验收合并 | squash 合入 main（Codex 开发 2 轮，评审 3 轮）|
| 2026-12-10 | frontend-dev | claude | T002 第 1 轮修改 794a419 | 5 项完成 |
| 2026-12-10 | reviewer | claude | T002 第 2 轮评审 | PASS（中途遇用量上限，恢复后完成）|
| 2026-12-10 | 统筹 | claude | T002 验收合并 | squash 合入 main；base.css 两段追加冲突，保留两段（选择器无重叠）|
| 2026-12-10 | 统筹 | claude | G1 通过；拆 S0 为 T004～T006，写 T004/T005 Codex 任务说明 | 等 LibreOffice、Pandoc 安装后派 Codex |
| 2026-12-10 | app-dev | codex | T004 S0a Word 路线 | 派出（CODEX_NETWORK=1） |
| 2026-12-10 | app-dev | codex | T005 S0a 导出链路 | 派出（CODEX_NETWORK=1） |
| 2026-12-10 | reviewer | claude | T005 第 1 轮评审 | PASS（必须 0，建议 7） |
| 2026-12-10 | 统筹 | claude | T005 验收合并 | 复核 OMML 数与符号问题；WPS 检查产品负责人回复正常；squash 合入 main（Codex 1 轮，评审 1 轮） |
| 2026-12-11 | app-dev | codex | T004 续跑（原进程写报告阶段过慢，停掉后 resume，只写报告） | 完成；统筹者代为提交 963a890 |
| 2026-12-11 | reviewer | claude | T004 第 1 轮评审 | 派出（要求独立核实 100% 转换率） |
| 2026-12-11 | reviewer | claude | T004 第 1 轮评审 | CHANGES_REQUESTED：必须 3（WMF 预览 129/715 全白、对照 PDF 缺公式、未支持字符中断运行且报告未限定适用范围）；独立核实 MTEF→LaTeX 714/715 一致、41 个人工 0 错误 |
| 2026-12-11 | app-dev | codex | T004 第 2 轮修改（resume 同一会话） | 派出 |
| 2026-12-11 | 统筹 | claude | 登记 T007（八、九年级样本补充验证） | 样本不入库（产品负责人定） |
| 2026-12-11 | app-dev | codex | T004 第 2 轮修改 13c1ce9 | 完成：预览 715/715 非全白，对照 PDF 恢复缺失公式，未支持字符记为失败 |
| 2026-12-11 | reviewer | claude | T004 第 2 轮增量评审 | 派出（续用第 1 轮评审员） |
| 2026-12-11 | reviewer | claude | T004 第 2 轮评审 | PASS（必须 0，建议 3） |
| 2026-12-11 | 统筹 | claude | T004 验收合并 | 核对 metrics、亲看对照 PDF 第 23 页公式已恢复；squash 合入 main（Codex 2 轮含 1 次 resume，评审 2 轮）；写好 T007 说明 |
| 2026-12-11 | app-dev | codex | T007 八、九年级样本跑 Word 路线 | 派出（CODEX_NETWORK=1） |
| 2026-12-11 | app-dev | codex | T007 Codex 自动运行 | 计划项全部完成后卡在最后总结（约 3 小时），统筹者停掉进程代为提交 feb3b07；此后 Codex 改为产品负责人在 CLI 手动执行 |
| 2026-12-11 | reviewer | claude | T007 评审 | PASS（必须 0，建议 5，疑问 1：八、九年级公式清单是否公开） |
| 2026-12-11 | 统筹 | claude | T007 验收合并 | 跑 test_word.py 通过；按产品负责人决定去掉八、九年级公式清单后 squash 合入 main |
| 2026-12-11 | app-dev | codex | T006 S0b 大模型切题 | 建好 worktree、写好 prompt，等产品负责人在 Codex CLI 里执行 |
| 2026-12-11 | app-dev | codex | T006 完成（产品负责人在 Codex CLI 手动执行） | 255 次调用；统筹者检查无 Key、八九年级产物已忽略后提交 1c80a82 |
| 2026-12-11 | reviewer | claude | T006 评审 | 派出（离线重算，不调用接口） |
| 2026-12-11 | reviewer | claude | T006 第 1 轮评审 | CHANGES_REQUESTED（必须 2：失败段仍计分、A 公式一致率按构造满分；建议 5；疑问 1） |
| 2026-12-11 | app-dev | codex | T006 第 2 轮修改 | prompt 写到 .codex-runs/T006-fix1.md，等产品负责人在 Codex CLI 执行（只离线重算） |
| 2026-12-11 | app-dev | codex | T006 第 2 轮修改完成（产品负责人在 Codex CLI 手动执行） | test_word/test_llm 通过、无 Key、无八九年级原文；统筹者提交 6c21f3c |
| 2026-12-11 | reviewer | claude | T006 第 2 轮评审 | 派出（离线重算，不调用接口）；本轮起产品负责人要求暂不使用 Codex，开发改派 Claude 子进程 |
| 2026-12-11 | reviewer | claude | T006 第 2 轮评审 | PASS（必须 0，建议 2：命令改相对路径、补 A 失败原因分布）；离线重算 t006-review2b 与报告一致 |
| 2026-12-11 | 统筹 | claude | T006 验收合并 | test_word/test_llm 通过，核对报告结论；本地产物 out/、八九年级 gold 移到主目录后删 worktree，squash 合入 main |
| 2026-12-11 | architect | claude | S0 汇总（G2 材料） | 派出，分支 docs/S0-summary，产出 docs/03-实验/S0-汇总.md |
| 2026-12-11 | architect | claude | S0 汇总 | 完成，分支 docs/S0-summary 1e4e259；G2 待决 5 项 |
| 2026-12-11 | reviewer | claude | S0 汇总评审 | 派出 |
| 2026-12-11 | reviewer | claude | S0 汇总评审 | CHANGES_REQUESTED（必须 3：说法过头、B 公式漏严格口径、§2/§15 引用不准；建议 8） |
| 2026-12-11 | architect | claude | S0 汇总第 2 轮修改 | 发回原 architect，建议项全部采纳 |
| 2026-12-11 | reviewer | claude | S0 汇总第 2 轮评审 | PASS（必须 0，建议 2：试通措辞、macOS 表述，不处理） |
| 2026-12-11 | 统筹 | claude | S0 汇总验收合并、G2 关口 | squash 合入 main；G2 六项按推荐通过，新增 T009 |
| 2026-12-11 | architect | claude | T009 G2 后修订总体设计 | 派出 |
| 2026-12-11 | architect | claude | T009 G2 后修订总体设计 | 完成，提交 28b6674 |
| 2026-12-11 | reviewer | claude | T009 评审 | 派出 |
| 2026-12-11 | reviewer | claude | T009 评审 | PASS（必须 0，建议 5） |
| 2026-12-11 | architect | claude | T009 第 2 轮：采纳建议 1～4 | 发回原 architect，建议 5 不处理 |
| 2026-12-11 | reviewer | claude | T009 第 2 轮评审 | 派出 |
| 2026-12-11 | reviewer | claude | T009 第 2 轮评审 | PASS（新增建议 1：§6.1 原生 .docx 也要清洗 WMF，记入 S3 注意事项） |
| 2026-12-11 | 统筹 | claude | T009 验收合并 | squash 合入 main |
| 2026-12-11 | app-dev | claude | T010 S1 工程骨架 | 派出 |
| 2026-12-11 | architect | claude | T016 按 §15 决定修订设计与 P10 | 派出 |
| 2026-12-11 | architect | claude | T016 按 §15 决定修订设计与 P10 | 完成 d353f7f；统筹者补两点发回 |
| 2026-12-11 | 统筹 | claude | §15 新增③统筹者直接定：MinerU 在 Windows 不可用时由 T008 比 PP-StructureV3 与 GLM 直读选效果好的作默认 | 记关口记录 |
| 2026-12-11 | reviewer | claude | T016 评审 | 派出 |
| 2026-12-11 | reviewer | claude | T016 评审 | PASS（必须 0，建议 3+若干小项，记入 PROGRESS 待下次改设计时一并处理） |
| 2026-12-11 | 统筹 | claude | T016 验收合并 | squash 合入 main |
| 2026-12-11 | app-dev | claude | T010 S1 工程骨架 | 完成 30685be，check 通过，smoke 验证窗口 |
| 2026-12-11 | reviewer | claude | T010 评审 | 派出 |
| 2026-12-11 | reviewer | claude | T010 评审 | PASS（必须 0，建议若干） |
| 2026-12-11 | app-dev | claude | T010 第 2 轮：采纳数据目录 data/、IPC 按域拆分、测试辅助函数、开发模式独立目录、will-navigate、ESLint 限制 | 发回原 app-dev |
| 2026-12-11 | reviewer | claude | T010 第 2 轮评审 | 派出 |
| 2026-12-11 | reviewer | claude | T010 第 2 轮评审 | PASS（必须 0） |
| 2026-12-11 | 统筹 | claude | T010 验收合并 | check + smoke 亲测通过，squash 合入 main |
| 2026-12-11 | app-dev | claude | T011 S1 数据目录与数据库迁移 | 派出 |
| 2026-12-11 | frontend-dev | claude | T014 S1 界面外壳 | 派出 |
| 2026-12-11 | app-dev | claude | T011 S1 数据目录与数据库迁移 | 完成 58fce82（node:sqlite，无新依赖） |
| 2026-12-11 | reviewer | claude | T011 评审 | 派出 |
| 2026-12-11 | reviewer | claude | T011 评审 | CHANGES_REQUESTED（必须 2：重建父表级联删数据、单实例锁；建议 5） |
| 2026-12-11 | app-dev | claude | T011 第 2 轮修改 | 发回原 app-dev，建议 1、2、3、5 一并采纳 |
| 2026-12-11 | frontend-dev | claude | T014 S1 界面外壳 | 完成 faab780（新增 react-router） |
| 2026-12-11 | reviewer | claude | T014 评审 | 派出 |
| 2026-12-11 | app-dev | claude | T011 第 2 轮修改 | 完成 5f80763（50 测试通过） |
| 2026-12-11 | reviewer | claude | T014 评审 | PASS（必须 0，建议 3） |
| 2026-12-11 | reviewer | claude | T011 第 2 轮评审 | 派出 |
| 2026-12-11 | 统筹 | claude | T014 验收合并 | 看过浅/深色截图与原型一致，squash 合入 main |
| 2026-12-11 | reviewer | claude | T011 第 2 轮评审 | PASS（必须 0，建议 2：smoke 用临时 userData；finally 恢复外键出错会盖原错误） |
| 2026-12-11 | 统筹 | claude | T011 验收合并 | worktree 与合并后 main 都跑 check + smoke 通过（59 测试），解 README 冲突，squash 合入 |
| 2026-12-11 | app-dev | claude | T012 S1 持久化任务队列 | 派出 |
| 2026-12-11 | app-dev | claude | T013 S1 设置后端 | 派出 |
| 2026-12-11 | app-dev | claude | T012 S1 持久化任务队列 | 完成 9b94593（87 测试，无新依赖） |
| 2026-12-11 | reviewer | claude | T012 评审 | 派出 |
| 2026-12-11 | app-dev | claude | T013 S1 设置后端 | 完成 7cc5314（129 测试，safeStorage 加密存 userData/secrets，无新依赖） |
| 2026-12-11 | reviewer | claude | T012 评审 | CHANGES_REQUESTED（必须 1：pump 两次取 now 丢唤醒；建议 4） |
| 2026-12-11 | app-dev | claude | T012 第 2 轮修改 | 发回原 app-dev，采纳：丢唤醒修复、显式依赖注入、取消超时只告警、放大测试等待 |
| 2026-12-11 | reviewer | claude | T013 评审 | 派出 |
| 2026-12-11 | app-dev | claude | T012 第 2 轮修改 | 完成 31dff14（100 测试，16 次并行重复全过；context.ts 加 tasks 字段） |
| 2026-12-11 | reviewer | claude | T013 评审 | CHANGES_REQUESTED（必须 1：截断后脱敏会漏半截 Key；建议若干） |
| 2026-12-11 | app-dev | claude | T013 第 2 轮修改 | 发回原 app-dev，采纳：先脱敏后截断、net.fetch、视觉 Key 不静默回退、非本机禁 http、Windows soffice 版本兜底 |
| 2026-12-11 | reviewer | claude | T012 第 2 轮评审 | 派出 |
| 2026-12-11 | reviewer | claude | T012 第 2 轮评审 | PASS（必须 0；提示与 T013 的 ctx/README 冲突） |
| 2026-12-11 | 统筹 | claude | T012 验收合并 | 合并后 main 跑 check（100 测试）+ smoke 通过，squash 合入 |
| 2026-12-11 | app-dev | claude | T013 第 2 轮修改 + 合入 main | 完成 5f695c2、dee5e7c（182 测试） |
| 2026-12-11 | reviewer | claude | T013 第 2 轮评审 | 派出 |
| 2026-12-11 | reviewer | claude | T013 第 2 轮评审 | PASS（必须 0，建议 2） |
| 2026-12-11 | 统筹 | claude | T013 验收合并 | 合并后 main 跑 check（182 测试）+ smoke（schema 3）通过，squash 合入 |
| 2026-12-11 | frontend-dev | claude | T015 S1 设置页 | 派出 |
| 2026-12-12 | frontend-dev | claude | T015 S1 设置页 | 完成 ad91aba（中途因额度中断后续做；192 测试） |
| 2026-12-12 | reviewer | claude | T015 评审 | 派出 |
| 2026-12-12 | reviewer | claude | T015 评审 | CHANGES_REQUESTED（必须 1：深色截图实为浅色；建议 5） |
| 2026-12-12 | frontend-dev | claude | T015 第 2 轮修改 | 发回原 frontend-dev，建议全部采纳 |
| 2026-12-12 | frontend-dev | claude | T015 第 2 轮修改 | 完成 1ea861a（194 测试） |
| 2026-12-12 | reviewer | claude | T015 第 2 轮评审 | 派出 |
| 2026-12-12 | reviewer | claude | T015 第 2 轮评审 | PASS（必须 0，建议 1） |
| 2026-12-12 | 统筹 | claude | T015 验收合并 | 看浅/深色截图（调用记录跨两次运行，设置重启后保留），合并后 main check（194 测试）+ smoke 通过，squash 合入；S1 开发任务全部完成 |
| 2026-12-12 | 统筹 | claude | G3 S1 阶段验收 | 产品负责人选"通过，开 S2"；写好交接后提示 /clear |
| 2026-12-12 | 统筹 | claude | 拆 S2 | 任务看板加 T017～T020 与 S2 通用约定（内容格式 v1、字段、版本会话、软删、资源）；产品负责人恢复使用 Codex |
| 2026-12-12 | app-dev | codex | T017 S2 题目后端 | 派出（prompt `.codex-runs/T017-brief.md`，产品负责人手动执行） |
| 2026-12-12 | frontend-dev | claude | T018 S2 题目编辑器与只读渲染组件 | 派出 |
| 2026-12-12 | 统筹 | claude | Codex 运行方式 | 产品负责人授权统筹者用脚本运行 Codex；新增 `scripts/codex-run.sh`，T017 改由脚本后台运行 |
| 2026-12-12 | frontend-dev | claude | T018 S2 题目编辑器与只读渲染组件 | 完成 8d0312a（290 测试，smoke:editor 15 步通过） |
| 2026-12-12 | reviewer | claude | T018 评审 | 派出 |
| 2026-12-12 | app-dev | codex | T017 S2 题目后端 | 脚本运行 18 分钟完成；统筹者复跑 check 240 测试通过，以 Codex 作者提交 |
| 2026-12-12 | reviewer | claude | T018 评审 | CHANGES_REQUESTED（必须 2：非 text 行内节点被加 mark 致保存失败；§8.4 不一致未成表；建议 5） |
| 2026-12-12 | frontend-dev | claude | T018 第 2 轮修改 | 发回原 frontend-dev，必须 2 + 建议 4 条采纳（第 5 条留 T019） |
| 2026-12-12 | reviewer | claude | T017 评审 | 派出 |
| 2026-12-12 | reviewer | claude | T017 评审 | PASS（必须 0，建议 7，疑问 1；小项并入 T019） |
| 2026-12-12 | 统筹 | claude | T017 验收合并 | 合并后 main check（240 测试）+ smoke（schema 4）通过，squash 合入 926a726 |
| 2026-12-12 | frontend-dev | claude | T018 第 2 轮修改 | 完成 927d5bd（313 测试，smoke:editor 17 步通过） |
| 2026-12-12 | reviewer | claude | T018 第 2 轮评审 | 派出（增量） |
| 2026-12-12 | reviewer | claude | T018 第 2 轮评审 | PASS（必须 0，建议 3，并入 T019） |
| 2026-12-12 | 统筹 | claude | T018 验收合并 | 看浅/深色截图；合并后 main check（359 测试）+ smoke + smoke:editor 通过，squash 合入 45ff10c |
| 2026-12-12 | frontend-dev | codex | T019 S2 题目页面 | 派出（scripts/codex-run.sh 后台运行） |
| 2026-12-12 | frontend-dev | codex | T019 S2 题目页面 | 脚本运行 23 分钟完成；统筹者复跑 check（372 测试）+ smoke/smoke:editor/smoke:question 通过，以 Codex 作者提交 |
| 2026-12-12 | reviewer | claude | T019 评审 | 派出 |
| 2026-12-12 | reviewer | claude | T019 评审 | PASS（必须 0，建议 5，疑问 1）；⌘Q 进程驻留属实 |
| 2026-12-12 | frontend-dev | codex | T019 第 1 轮修复 | 合并前修 ⌘Q 退出与保存失败离开无提示（.codex-runs/T019-fix1.md） |
| 2026-12-12 | frontend-dev | codex | T019 第 1 轮修复 | 7 分钟完成；复跑 check（380 测试）+ 3 个 smoke 通过，以 Codex 作者提交 |
| 2026-12-12 | reviewer | claude | T019 第 2 轮评审 | 派出（增量） |
| 2026-12-12 | reviewer | claude | T019 第 2 轮评审 | PASS（必须 0，建议 3） |
| 2026-12-12 | 统筹 | claude | T019 验收合并 | 看详情/编辑页截图；合并后 main check（380 测试）+ smoke + smoke:editor + smoke:question 通过，squash 合入 |
| 2026-12-12 | qa | claude | T020 S2 阶段验收测试 | 派出 |
| 2026-12-12 | qa | claude | T020 S2 阶段验收测试 | 完成 96177cd（accept:s2 31/31 ×4 次，无缺陷） |
| 2026-12-12 | reviewer | claude | T020 评审 | 派出 |
| 2026-12-12 | reviewer | claude | T020 评审 | PASS（必须 0，建议 5） |
| 2026-12-12 | 统筹 | claude | T020 验收合并 | 看截图；合并后 main check（380 测试）+ accept:s2 31/31 通过，squash 合入 71f725d；S2 任务全部完成，准备 G3 |
| 2026-12-12 | 统筹 | claude | G3 S2 阶段验收 | 产品负责人选"通过，开 S3"；写好交接后提示 /clear |
| 2026-12-12 | 统筹 | codex | S3 拆分与 T021 离线准备 | 已登记 T021～T032，冻结三套评分基准并核对旧切题结果、合成 OMML 回读。待新样本，未派发开发或评审 |
| 2026-12-12 | app-dev | codex | T023 公式规范化与编辑器接入 | 派出，独立副本开发 |
| 2026-12-12 | app-dev | codex | T024 Word 文件处理 | 派出，独立副本开发，统筹者负责预检、对照页和集成 |
| 2026-12-12 | reviewer | codex | T023 工作区副本评审 | 派出 |
| 2026-12-12 | 统筹 | codex | T023、T024 接续 | 原子代理用量中断后，取回已有代码与测试，集成到当前工作区 |
| 2026-12-12 | app-dev | codex | T025 Word 内容流 | 派出，GPT-6.2-Sol xhigh |
| 2026-12-12 | app-dev | codex | T026 入库隔离与持久化 | 派出，GPT-6.2-Sol xhigh |
| 2026-12-12 | reviewer | codex | T023 复审、T024 评审 | 派出，GPT-6.2-Sol xhigh |
| 2026-12-12 | app-dev | codex | T023 范数边界返工 | GPT-6.2-Sol xhigh |
| 2026-12-12 | app-dev | codex | T024 损坏包校验返工 | GPT-6.2-Sol xhigh |
| 2026-12-12 | reviewer | codex | T025、T026 评审 | GPT-6.2-Sol xhigh |
| 2026-12-12 | app-dev | codex | T025 保真返工 | GPT-6.2-Sol xhigh，处理原图匹配、非数学对象和公式边界 |
| 2026-12-12 | reviewer | codex | T023、T024 复审 | GPT-6.2-Sol xhigh，含桌面 IPC 与转换集成 |
| 2026-12-12 | app-dev | codex | T026 段落和元素位置校验 | GPT-6.2-Sol xhigh，统一 T025 引用范围 |
| 2026-12-12 | app-dev | codex | T023 修饰线段与平行关系 | GPT-6.2-Sol xhigh，补横线、向量等操作数 |
| 2026-12-12 | app-dev | codex | T024 取消预检 | GPT-6.2-Sol xhigh，传递取消信号到工具探测进程 |
| 2026-12-12 | reviewer | codex | T026 增量复审 | GPT-6.2-Sol xhigh，复核引用位置 |
| 2026-12-12 | reviewer | codex | T024、T025 增量复审 | GPT-6.2-Sol xhigh，T024 对齐 UTF-16，T025 尚需证明图片和原件的对应关系 |
| 2026-12-12 | app-dev | codex | T025 原图与对象映射 | GPT-6.2-Sol xhigh，研究旧 DOC 中的对象引用，保留无法确认时的警告 |
| 2026-12-12 | app-dev | codex | T025 原图回查方案 | GPT-6.2-Sol xhigh，只读并行调查隔离副本定位 |
| 2026-12-12 | 统筹 | codex | T023、T024、T026 工作区验收 | 各项独立评审通过。实开 Electron 检查编辑器及题目页，核对浅色、深色截图。三份 DOC 通过预检和对照页检查，原生 File 传递 DOCX 成功。T025 继续回查原图 |
| 2026-12-12 | reviewer | codex | T025 原件结构与资源入库复审 | GPT-6.2-Sol xhigh，核对来源引用、边界和跨进程验收脚本 |
| 2026-12-12 | 统筹 | codex | T025 验收与 T023～T026 交接 | 四项独立评审均通过。桌面 check 514/514、smoke、smoke:editor、smoke:question、smoke:word 通过。三套来源重开后核对 241 处原图，234 个唯一资源，2732/2734 个公式直接转换，另两处保留预览。仅在当前工作区交付，未提交、未推送。下一批 T027 与 T029 |
