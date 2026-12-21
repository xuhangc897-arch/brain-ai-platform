# 三层数据架构 v3

## 数据边界

- localStorage：仅保存学生当前未提交状态、页面进度和可靠上传队列，不作为正式研究数据来源。
- `experiment_submissions`：保存资格审查、四个实验和海报的正式成果，每次主动提交形成不可变记录。
- `learning_records`、`ai_chat_records`、`agent_interventions`：分别保存学习行为、AI 提问及回答状态和智能支架过程。
- `ai_chat_records` 的新记录先保存问题，再保存 AI 回答；`ai_prompt_events` 单独保存提问提醒的展示、点击和关闭事件。
- 正式学生的 AI 待同步队列按学生隔离，最多 1000 条、最长保留 365 天；满额时停止发送新问题，不丢弃旧问题。提醒事件队列使用相同上限。
- `experimentRecords`：只作为历史兼容集合保留；新实验正式提交和新 AI 问答不再写入该集合。

## 正式提交与报告

学生端通过 `submitExperimentSubmission()` 构建统一结构并先写入独立 outbox。只有 `saveExperimentSubmission` 确认写入或确认重复后，页面才携带 `submissionId` 打开报告。正式学生的报告通过 `getLatestExperimentSubmission` 读取已确认提交；游客报告是明确标识的本地预览。

教师端通过 `getExperimentSubmissionsAdmin` 合并新正式提交和历史 `experimentRecords` submission，通过 `getAiChatRecordsAdmin` 合并新单条 AI 记录和历史批量 AI logs。

教师数据管理继续只通过云函数访问受保护集合：`getStudentsAdmin` 返回不含密码的分页学生名单，`deleteStudentAdmin` 只删除学生账号文档并保留历史研究数据；`createExperimentRecordAdmin` 以统一正式提交结构新增教师审计记录，`deleteExperimentRecordAdmin` 只允许删除 `experiment_submissions` 或历史 `experimentRecords` 中的正式 submission。删除正式提交不会级联删除已经生成的学习记忆或学习诊断。

## CloudBase 部署要求

新增集合：

- `experiment_submissions`
- `ai_chat_records`
- `ai_prompt_events`

三个集合均应禁止 Web 客户端直接读写，只允许云函数访问。`askAiChat` 需要与学生登录函数相同的 `STUDENT_SESSION_SECRET` 和 AI 服务密钥 `OPENAI_API_KEY`。部署云函数与静态页面时，先部署云函数并确认其 HTTP 网关可用，再切换页面请求地址。建议索引：

- `experiment_submissions`：`studentId + experimentId + uploadedAt`、`submissionId`
- `ai_chat_records`：`studentId + experimentId + uploadedAt`、`clientRecordId`、`recordId`
- `ai_prompt_events`：`studentId + experimentId + uploadedAt`、`eventId`

部署顺序：先创建集合、权限和索引，再部署 `cloudbase.json` 中列出的云函数，最后部署静态站点。部署后使用正式测试学生和教师账号验证提交、最新报告、AI 单条记录、学生账号管理、正式实验记录管理及后台导出。

## 个人探究档案的学号关联

后台入口为 `admin/dashboard.html` → 个人探究档案 → 学号关联。班级和现学号以云端学生名单为准。「核对探究记录」支持按姓名或学号选择学生，查看四次实验内容，并预览单人双面档案。

1. 在 CloudBase 新建空集合 `portfolio_identity_decisions`，禁止客户端直接读写。建议按 `className + _id` 建索引。现有学生账号和提交无需迁移或回填。
2. 管理员在获授权的 `teachers` 文档上设置 `portfolioClasses` 字符串数组，值与学生资料的 `class` 一致。缺少配置、空数组、非在职教师和未登录请求没有访问权限。仅使用 SDK 调用，不启用匿名 HTTP 入口。设置函数并发与调用配额，监测失败率，日志不含学生资料。
3. 部署 `portfolioIdentityAdmin`，再构建并发布静态站点。用测试教师核对候选、未授权班级、取消、确认、刷新和撤销，再用学生账号确认拒绝访问。
4. `classes` 获取可管理班级，`list` 只读预览。按班级读取正式提交及历史 submission 的身份元数据，匹配同班唯一同名学生。旧号仍在使用、同名多人、姓名不一致或历史证据发生变化时暂停关联。小组变化可以在核实后确认。覆盖次数按实验去重，不能用于推断答题质量。
5. `confirm` 和 `revoke` 由教师逐项确认，服务端重新核对来源和版本。仅追加 schemaVersion 1 的决定，含班级、旧/现学号、证据摘要、操作、版本、教师 UID 和时间。同一班级和旧号的同版决定使用相同的散列文档 ID，并发冲突时先刷新。撤销后不删除历史决定。
6. 档案服务须先验证教师及班级权限，再在服务端调用同一班级的 `snapshot`。只使用 `members[].sourceIds` 和相同班级读取该学生四次实验的记录，不信任页面传来的学号集合。保留各次提交的原始来源，不将关联用于登录、学生报告、诊断或常规数据导出。

回滚时先撤回静态入口，再停用新函数并移除新增班级授权。保留受保护的决定集合以便审计。不得回写学生账号或历史实验记录。

## 个人探究档案的四次实验数据

教师在「核对探究记录」选择学生，点击「查看记录」。`portfolioIdentityAdmin` 的 `inquiry` 操作只接收班级和名单学号。服务器重新获取学号关联状态，按班级、确认过的学号和姓名筛选。仅读取每个实验选中版本的正文，校验来源身份、实验与时间。历史学号关联存在冲突时停止使用该关联。对唯一在册且姓名非空的学号，逐条核对提交姓名，保留本人提交和已确认来源，排除同号异名、缺名提交。list 的 members[].withheld 为存在已排除记录的实验 ID 数组，inquiry、batch 的对应 section 增加可选 identityHold 布尔值。仍有匹配提交时按原规则选择最新一份，只有待核记录时显示“身份待核”，不计入未提交。无姓名的在册学生不能生成，缺号或重复学号仍阻止整班导出。

- 选用最近上传的正式提交，缺少上传时间时依次取提交或创建时间。同一时间优先新版集合，再按文档 ID 排序。整份选用，不拼接不同版本。保留来源学号、时间和提交数。未上传为未提交，不补零。
- `inquiry.js` 兼容正式提交及旧版 data / payload 中的 fullState。只返回研究问题、假设、变量、测量汇总所需字段及结论等白名单内容。保留不同的小组答案，个人结论缺失时不把判断题当成结论。无反思、问卷、测验、对话、头环观察正文或逐题回忆原文。
- `admin/portfolio-data.js` 的 `BrainInquiryPortfolio.build(inquiry)` 生成 schemaVersion 1 的个人档案，含学生资料和四个有序 sections。每项含实验标识、标题、提交数、状态、测量列表和核对提示。已提交项另含研究文本、变量及来源信息。此数据由当前请求生成，不新增档案数据库写入或本地持久化。
- 实验一按测量编号提取最终容量，低于起始长度单列。实验二按每轮答对数除以实际作答数取整，观察刺激不计分，漏答另列。零次作答不计算正确率。
- 实验三按测量编号核对两种条件，先测减后测。实验四优先使用非空 attemptHistory，按测量编号保留重测，由共享的 BrainStrategyResults 完成配对和策略减复述的比较。两种差值均用原始分数和题数计算，百分比的差用百分点表示，保留一位小数精度。配对不完整仅展示原始可用结果。
- 上线前先更新同名云函数，再发布静态站点。回滚时先还原静态入口再回退函数至仅关联版本。无数据库迁移。

## 双面 A4 个人档案

进入「个人探究档案」→「核对探究记录」→「查看记录」→「预览双面 A4」。先核对尚未关联的旧号。打印选 A4 纵向、实际大小、长边翻转，关闭浏览器页眉页脚。预览打开时只打印档案，不打印核对区和管理按钮。另存单人 PDF 使用系统打印对话框。

`admin/portfolio-sheets.js` 的 `BrainPortfolioSheets.layout(profile)` 接收第三步生成的档案，生成两页以磅为单位的绘制指令。`preview(host, profile)` 用 SVG 呈现相同内容。模板读取 `portfolio-data.js` 保留的各轮结构化字段，不从长句中反推分数。前两项和后两项各占一面。未提交和无测量分别标明，重测独立列出。个人与小组填写的文本不同时分别标明，变量优先分行。内容多时依次收紧留白、合并变量行和减小字号。超限时保留核对界面的完整原文，拒绝生成不完整档案。单人预览无需新增接口、存储或数据迁移。

## 批量导出个人档案

「核对探究记录」提供「导出全班 PDF」。按学号或姓名筛选后还可以仅导出匹配学生。以按钮上的人数和页数为准，学生下拉框只用于单人查看。待确认、需核查的历史关联不纳入汇总。导出前提示教师核对。缺交保留位置，学生按当前学号升序排列，每人两页，适合 A4 实际大小、双面长边翻转。

- `portfolioIdentityAdmin` 的 list 增加 rosterCount、batchVersion。batch 接收 className、batchVersion 和 1 到 4 个不重复的在册 studentIds。每批重新验证权限、名单、有效关联和提交元数据，按请求顺序调用 readInquiry，超出 900 KiB 时前端减少单批人数。版本依据提交标识、时间和身份字段计算，原地修改答案时也须更新 updatedAt。
- `admin/portfolio-batch.js` 逐人使用原档案数据和双面模板，在浏览器复用一张 300 dpi 画布生成图像型 PDF。无可检索文本层。最后一次 list 复核版本，通过后才提供下载。取消、读取失败、名单身份不完整、超页或版本不一致时不提供残缺文件。切换筛选、详情或离开页面时释放下载链接。下载后的文件由教师妥善保管。
- 先部署档案云函数再发布后台静态文件。回滚时先恢复单人版页面再回退云函数。无数据迁移，批量导出不写入数据库或云存储。
