#!/usr/bin/env python3
"""关卡设计工具：为每关算最优前沿与贪心基线，据此定目标值与星级阈值，
并生成 配置表/levels.csv 与 配置表/level_tiles.csv。

跑：python3 Tools/design_levels.py

为什么要工具：目标值与星级阈值**必须从数据推出来**（关卡设计.md §5.2），
手拍的阈值没法保证「贪心必须失败」和「三星需要优于人工首解」。

只用标准库。地图规模：半径 3 的六边形 37 格（关卡设计.md §4）。
"""
import csv, io, json, pathlib, sys
from fractions import Fraction
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from prototype_eval import (Rules, Board, eval_board, greedy, effective, fmt,
                            capped_progress, frontier, enumerate_layouts)

R = Rules()
OUT = pathlib.Path(__file__).resolve().parent.parent / "配置表"

FLAT, HILLS, MTN, MTN2 = (
    "TERRAIN_GRASS", "TERRAIN_GRASS_HILLS",
    "TERRAIN_GRASS_MOUNTAIN", "TERRAIN_PLAINS_MOUNTAIN",
)
OCEAN = "TERRAIN_OCEAN"   # 海洋，是否可建区域=否；海岸(TERRAIN_COAST)在文明 6 里可建，不能当填充用
FOREST, JUNGLE = "FEATURE_FOREST", "FEATURE_JUNGLE"
CAMPUS, GOV, CENTER = "DISTRICT_CAMPUS", "DISTRICT_GOVERNMENT", "DISTRICT_CITY_CENTER"
HOLY = "DISTRICT_HOLY_SITE"
COMMERCIAL, THEATER = "DISTRICT_COMMERCIAL_HUB", "DISTRICT_THEATER"


def ring3():
    """半径 3 的轴向坐标全集（37 格）。"""
    out = []
    for q in range(-3, 4):
        for r in range(-3, 4):
            if max(abs(q), abs(r), abs(q + r)) <= 3:
                out.append((q, r))
    return out


def make(center, mountains=(), hills=(), forests=(), water=(), districts=(), land=None):
    """默认草原；指定处放丘陵、山脉/森林/水域；districts 是 (坐标, 区域id)。

    land 若给出，则**只有列出的格子是陆地**，其余全为海岸（不可建）。
    这是隔离「诱饵」与「协同块」的手段——见 设计/关卡设计.md §2.0.1：
    两者若连通，贪心会顺着连通区把协同块自己填满。
    """
    t = {}
    for p in ring3():
        t[p] = {"地形": FLAT, "地貌": None, "区域": None}
    if land is not None:
        keep = set(land) | set(mountains) | {center}
        for p in ring3():
            if p not in keep:
                t[p]["地形"] = OCEAN
    for p in hills:
        t[p]["地形"] = HILLS
    for p in mountains:
        t[p]["地形"] = MTN
    for p in water:
        t[p]["地形"] = OCEAN
    for p in forests:
        t[p]["地貌"] = FOREST
    t[center]["区域"] = CENTER
    for p, d in districts:
        t[p]["区域"] = d
    return Board(t)


def render(board):
    """把盘面画成可眼检的 ASCII 图。"""
    rows = []
    for r in range(-3, 4):
        cells = []
        for q in range(-3, 4):
            if max(abs(q), abs(r), abs(q + r)) > 3:
                cells.append("  ")
                continue
            t = board.tiles[(q, r)]
            if t["区域"] == CENTER:
                c = "◎"
            elif t["区域"]:
                c = "■"
            elif t["地形"] == MTN:
                c = "▲"
            elif t["地形"] == OCEAN:
                c = "~"
            elif t["地貌"] == FOREST:
                c = "♣"
            else:
                c = "·"
            cells.append(c + " ")
        rows.append(" " * (r + 3) + "".join(cells))
    return "\n".join("    " + x for x in rows)


YT = "科技"
LEVELS = []


def level(lid, name, board, palette, budget, kind, motif, note, civ="CIVILIZATION_GERMANY",
          leader="LEADER_BARBAROSSA"):
    """kind ∈ {普通, 教学, 对照}，语义见 设计/关卡设计.md §1.1 / §1.2。"""
    assert kind in ("普通", "教学", "对照"), kind
    g_board, steps = greedy(R, board, palette, budget, YT, civ)
    G = eval_board(R, g_board, civ)[0].get(YT, Fraction(0))
    fr = frontier(R, board, palette, budget, civ)
    V = fr[budget][0]
    # 目标值：落在贪心与最优之间，靠最优一侧；取半整数网格上的一格
    # 目标值＝贪心基线 + 一个最小步长（0.5）。
    #   2026-09-25 改：原先取 G 与 V 之间偏最优的一侧，但评级改为按产出值之后
    #   逻辑反转了 —— 通关门槛应当贴近贪心（低门槛人人能过），挑战交给星级阈值。
    #   把 T 压到最低，也把 V−T 这段空间全部留给三档星级。
    T = (G + Fraction(1, 2)) if V > G else V            # V==G 时是教学关/对照关
    # 星级阈值＝**产出值**（2026-09-25 改；原先按剩余预算，见 关卡设计.md §8）
    #   三星 = 设计期穷举出的最优值 V（运行时只比数字，不需要求解器）
    #   二星 = T 与 V 的中点，对齐到 0.5，且必须严格大于 T
    #   产出粒度是 0.5，所以 V − T < 1 的紧关卡放不下三档，二星退化为等于三星
    star3 = V
    mid = Fraction(int((T + (V - T) / 2) * 2 + Fraction(1, 2)), 2)
    star2 = mid if T < mid < V else V
    need = next((k for k in range(1, budget + 1) if fr[k][0] >= T), budget)
    tiers = 3 if star2 < star3 else 2
    LEVELS.append(dict(lid=lid, name=name, board=board, budget=budget, T=T, G=G, V=V,
                       fr=fr, need=need, star3=star3, star2=star2, tiers=tiers,
                       kind=kind, palette=palette,
                       goal_kind="单一产出达标", goal_types=YT, goal_value=fmt(T),
                       g_ok=(G >= T), baseline=fmt(G),
                       motif=motif, note=note, civ=civ, leader=leader, steps=steps))
    print("\n" + "=" * 70)
    print("%s 「%s」　预算 %d　母题 %s　类别 %s　文明 %s"
          % (lid, name, budget, motif, kind, civ.replace("CIVILIZATION_", "")))
    print(render(board))
    print("    图例  ◎城市中心  ▲山脉  ♣森林  ~海洋  ·平地")
    print("    %s" % note)
    print("    贪心基线 = %s   最优(预算%d) = %s   目标值 = %s"
          % (fmt(G), budget, fmt(V), fmt(T)))
    print("    最优前沿 " + "  ".join("k=%d:%s" % (k, fmt(v)) for k, (v, _) in sorted(fr.items())))
    print("    星级阈值（产出值）：一星 %s（＝目标）  二星 %s  三星 %s（＝最优）%s"
          % (fmt(T), fmt(star2), fmt(star3),
             "" if tiers == 3 else "　合并档位"))
    print("    达标最少 %d 步（约束值 %d）" % (need, budget))
    if kind == "普通":
        print("    %s" % ("✅ 贪心失败，关卡成立" if G < T else "❌ 贪心达标，关卡不合格"))
    elif kind == "教学":
        print("    教学关：贪心可达标（关卡设计.md §1.1 的例外）")
    else:
        print("    对照关：判据是交叉代入劣化，不要求贪心失败（关卡设计.md §1.2）")


def qualifies(L):
    """普通关的合格判据：贪心基线**没有**达成目标（关卡设计.md §1）。

    单产出看一个数，多产出看目标向量是否被全部满足 —— 两者都归结为
    「贪心有没有过关」，所以合格判据只有一条，不随目标形态分叉。
    """
    return not L["g_ok"]


# ══════════════════════════════════════════════════════════════════════
# 多产出关卡（设计/关卡设计.md §7.4）
#
# 单产出关卡是「先算贪心基线 G，再定目标值 T = G + 0.5」。多产出这么做会
# 循环依赖：封顶贪心的标量化需要目标向量，而目标向量又要从贪心推。
# 所以多产出关卡**把流程反过来**：先由穷举定目标向量，再验证贪心达不到。

def mlevel(lid, name, board, palette, budget, kind, motif, note, yields,
           civ="CIVILIZATION_GERMANY", leader="LEADER_BARBAROSSA"):
    """多产出同时达标的关卡。目标向量取「最均衡的可达布局」。

    为什么是最均衡那一点：多产出关卡的设计意图是**逼玩家拆分预算**，而拆分
    正是单指标贪心的盲区。若目标向量偏向某一种产出，关卡就退化成单产出关。
    """
    layouts = enumerate_layouts(R, board, palette, budget, yields, civ)
    U = dict((y, max(v[y] for _, v in layouts)) for y in yields)      # 各产出的单独上界

    def balance(v):
        return min(v[y] / U[y] if U[y] else Fraction(0) for y in yields)

    # B＝最均衡的可达布局（各产出相对自己上界的最低占比最高的那一点）
    _, B = max(layouts, key=lambda pv: (balance(pv[1]), sum(pv[1].values())))
    # 从可达值中选目标。普通关检查通过的合计至少三档。教学关必须同时触发两条规则。
    T = {y: max((v[y] for _, v in layouts if v[y] < B[y]), default=B[y]) for y in yields}
    if kind == "教学":
        T = B.copy()
    if lid == "L-10":
        # 书院不受损，圣地至少获得一次广场叠加的等值收益。
        faith = sorted({v["信仰"] for _, v in layouts if v["科技"] == B["科技"]})
        T = {"科技": B["科技"], "信仰": faith[-3]}
    sumT = sum(T.values(), Fraction(0))

    g_board, steps = greedy(R, board, palette, budget, None, civ,
                            score=capped_progress(T))
    gtot = eval_board(R, g_board, civ)[0]
    Gv = dict((y, gtot.get(y, Fraction(0))) for y in yields)
    g_meets = all(Gv[y] >= T[y] for y in yields)

    passing = [(p, v) for p, v in layouts if all(v[y] >= T[y] for y in yields)]
    star3 = max(sum(v.values()) for _, v in passing)
    scores = sorted(set(sum(v.values()) for _, v in passing))
    if kind == "普通" and len(scores) < 3:
        raise ValueError("%s 达标布局仅有 %s 档" % (lid, len(scores)))
    star2 = scores[len(scores) // 2]
    tiers = len(scores)
    best_plan = max(passing, key=lambda pv: sum(pv[1].values()))[0]
    need = min(len(p) for p, _ in passing)

    LEVELS.append(dict(lid=lid, name=name, board=board, budget=budget,
                       T=sumT, G=sum(Gv.values(), Fraction(0)), V=star3,
                       fr={budget: (star3, best_plan)}, need=need,
                       star3=star3, star2=star2, tiers=tiers,
                       kind=kind, palette=palette, targets=T, g_ok=g_meets,
                       baseline="|".join("%s:%s" % (y, fmt(Gv[y])) for y in yields),
                       goal_kind="多产出同时达标",
                       goal_types="|".join(yields),
                       goal_value="|".join("%s:%s" % (y, fmt(T[y])) for y in yields),
                       motif=motif, note=note, civ=civ, leader=leader, steps=steps))
    print("\n" + "=" * 70)
    print("%s 「%s」　预算 %d　母题 %s　类别 %s　文明 %s　**多产出**"
          % (lid, name, budget, motif, kind, civ.replace("CIVILIZATION_", "")))
    print(render(board))
    print("    图例  ◎城市中心  ▲山脉  ♣森林  ~海洋  ·平地")
    print("    %s" % note)
    print("    各产出单独上界 " + "  ".join("%s≤%s" % (y, fmt(U[y])) for y in yields))
    print("    最均衡的可达布局 B " + "  ".join("%s=%s" % (y, fmt(B[y])) for y in yields))
    print("    目标向量 T " + "  ".join("%s≥%s" % (y, fmt(T[y])) for y in yields)
          + "　合计 %s" % fmt(sumT))
    print("    贪心（封顶求和标量化）得到 " + "  ".join("%s=%s" % (y, fmt(Gv[y])) for y in yields))
    print("    星级阈值（合计产出）：一星 %s（＝目标合计）  二星 %s  三星 %s%s"
          % (fmt(sumT), fmt(star2), fmt(star3), "" if tiers == 3 else "　教学关达标即三星"))
    print("    达标最少 %d 步（约束值 %d）" % (need, budget))
    print("    最优（达标布局中合计最高） %s"
          % [(p, R.name(effective(R, d, civ))) for p, d in best_plan])
    if kind == "普通":
        print("    %s" % ("❌ 贪心已同时达标，关卡不合格" if g_meets
                          else "✅ 贪心达不到目标向量，关卡成立"))


# ══════════════════════════════════════════════════════════════════════
# 六关设计。外环（半径 3）一律设为海岸以压缩可建格，这既让搜索可穷举，
# 也让地图更像一座真实的沿海城市而不是一张空棋盘。
OUTER = [p for p in ring3() if max(abs(p[0]), abs(p[1]), abs(p[0] + p[1])) == 3]

# ── L-01 教学 · 主要档相邻（山脉每座 +1）──────────────────────────
level("L-01", "读山", make((0, 0), mountains=[(2, 0), (2, -1), (-2, 0), (-2, 1)],
                           water=OUTER),
      [CAMPUS, HOLY], 2, "教学", "无",
      "两侧各有一对山脉。目标：学会「每座山 +1」是主要档，优先把学院放到山边。")

# ── L-02 教学 · 标准档相邻（区域之间每 2 个 +1）────────────────────
level("L-02", "抱团", make((0, 0), water=OUTER),
      [CAMPUS, HOLY, COMMERCIAL], 3, "教学", "无",
      "全图无山无林。学院通过相邻的其他区域获得标准档加成，放成一团比孤立放置更高。")

# ── L-03 教学 · 政府广场（自身零产出，给每个邻居 +1）───────────────
mlevel("L-03", "枢纽", make((0, 0), water=OUTER,
       districts=[((-1, 0), CAMPUS), ((1, -1), HOLY)]),
       [GOV], 1, "教学", "无", "把市政广场放在学院和圣地的共同邻格。", ["科技", "信仰"])

# ── L-04 母题 A · 争格 ── **故意保留的反向回归用例** ────────────────
# 母题 A 已删除（关卡设计.md §2.2）：它只能靠贪心的平局打破来"通过"。
# 这张盘面**留在脚本里**是有用的 —— 它在强基线（平局取最优）下必须不合格。
# 若哪天有人把 greedy(best_ties=False) 改回去，这一关会重新"通过"并入表，
# 从而暴露基线被削弱。它不入配置表（emit() 会跳过并列名）。
level("L-04", "一格双优",
      make((0, 0),
           mountains=[(2, 0), (2, -1), (3, -2), (3, 0), (-3, 2), (-3, 0)],
           land=[(1, 0), (3, -1), (-3, 1)]),
      [CAMPUS, HOLY], 2, "普通", "A",
      "(1,0) 挨 2 山又挨城市中心；两个诱饵各挨 2 山但孤立。贪心去吃两个诱饵，最优必须占住 (1,0)。")

# ── L-05 母题 B · 集群中心（预算 4；低于 4 数学上不成立）────────────
# 协同块＝城市中心周围 4 格互相相邻；诱饵＝4 个隔海的靠山孤格，各 +1。
level("L-05", "组团",
      make((0, 0),
           mountains=[(3, -1), (0, 3), (-3, 1), (0, -3)],
           land=[(1, 0), (1, -1), (0, 1), (-1, 1),          # 协同块
                 (3, 0), (1, 2), (-3, 2), (1, -3)]),        # 诱饵（各挨 1 山）
      [CAMPUS, HOLY, GOV, COMMERCIAL], 4, "普通", "B",
      "4 个隔海孤格各挨 1 山；中心周围 4 格互相相邻。四种区域各一座，贪心会先拿山边诱饵。")

# ── L-06 母题 C · 投资型放置 ──────────────────────────────────────
# 2026-09-25 重做。第一版在这张 37 格地图上贪心达标，我当时归因为「半径 3 对母题 C
# 偏紧」——**这个归因是错的**。用几何搜索穷举「4 个互不相邻的诱饵 + 一个远离中心的
# 菱形协同块」的所有摆法，合格方案有 140612 个；真正的原因是第一版协同块的形状不对
# （5 格链状，内部相邻对不够，而且挨着诱饵）。
#
# 协同块＝菱形 4 格 {(2,0),(3,0),(3,-1),(2,1)}：内部 5 对相邻，缺的那条边正好是
# 两个政府广场之间（它们互不需要相邻）。最优＝两学院占 (2,0)(3,0)，两政府广场占
# (2,1)(3,-1)，两个学院各自「2 座政府广场 +2」「3 个相邻区域 +1.5」= 3.5，合计 7。
COMBO_CLUSTER = [(2, 0), (3, 0), (3, -1), (2, 1)]
COMBO_BAITS = [(-3, 0), (-3, 3), (0, -3), (0, 2)]
COMBO_MTN = [(-2, 0), (-2, 3), (0, -2), (0, 3)]

level("L-06", "先修路",
      make((0, 0), mountains=COMBO_MTN, land=COMBO_CLUSTER + COMBO_BAITS),
      [CAMPUS, GOV, HOLY, COMMERCIAL], 4, "普通", "C",
      "协同块远离城市中心与山脉，单独放一个区域进去一分不得。四种区域各一座，先修路后成团。")

# ── L-08 / L-09 母题 E · 同一片地形，只换文明 ────────────────────────
# 这一对是 GDD §6 验证指标「文明有差异」的实测关卡，所以**地形必须逐格相同**
# （check_config 规则 18 会校验这一点）。
#
# 协同块扩到紧凑 5 格（内部 7 对相邻，是 5 格的上限），预算 5，诱饵 5 个。
# 德国在这一关等价于常规文明：汉萨替换的是工业区、只影响生产力，与科技无关。
E_CLUSTER = [(2, 0), (3, 0), (3, -1), (2, 1), (2, -1)]
E_BAITS = [(-3, 0), (-3, 3), (0, -3), (0, 2), (3, -3)]
E_MTN = [(-2, 0), (-2, 3), (0, -2), (0, 3), (2, -3)]


def e_board():
    # L-08/L-09 共用同一片地形；所有可放置格设为草原丘陵，
    # 因为韩国书院的 District_ValidTerrains 只允许丘陵地形。
    return make((0, 0), mountains=E_MTN, hills=E_CLUSTER + E_BAITS,
                land=E_CLUSTER + E_BAITS)


level("L-08", "成团",
      e_board(), [CAMPUS, GOV, HOLY, COMMERCIAL, THEATER], 5, "普通", "E",
      "常规文明版。学院要抱团、要贴山；五种区域各一座，最优仍集中在东侧协同块。")

# 继承德国的三星样板。每个辅助区域最多移动一次，只枚举改址后的新增格。
def relocation_level(previous):
    original = previous["fr"][5][1]
    board = e_board()
    for p, district in original:
        board = board.copy_with(p, district)
    civ = "CIVILIZATION_KOREA"
    movable = [HOLY, COMMERCIAL, THEATER]
    def moved(plan):
        result = board
        for pos, district in original:
            if district in [d for _, d in plan]:
                result = result.copy_with(pos, None)
        for pos, district in plan:
            result = result.copy_with(pos, district)
        return result
    def science(plan):
        return apply_plan(dict(board=moved(plan), civ=civ), [])
    import itertools
    fr = {}
    for n in (1, 2, 3):
        plans = [list(zip(spots, ds)) for ds in itertools.combinations(movable, n)
                 for spots in itertools.permutations(sorted(board.empties(R)), n)]
        fr[n] = max(((science(p), p) for p in plans), key=lambda pair: pair[0])
    targets = [fr[n][0] for n in (1,2,3)]
    assert science([]) < targets[0] < targets[1] < targets[2]
    LEVELS.append(dict(lid="L-09", name="各自为政", board=board, budget=3,
        T=targets[0], G=targets[2], V=targets[2], fr=fr, need=1, star3=targets[2],
        star2=targets[1], tiers=3, kind="对照", palette=movable, goal_kind="单一产出达标",
        goal_types=YT, goal_value=fmt(targets[0]), baseline=fmt(targets[2]),
        motif="E", note="迁出书院旁的三个普通区域。", civ=civ, leader="LEADER_SEONDEOK",
        steps=[], relocation=True, final=moved(fr[3][1])))


# ── L-07 / L-10 母题 B+C · 多产出 ───────────────────────────────────
# 协同块转到南侧（把 L-06 的菱形绕原点转 60°：(q,r) → (-r, q+r)），5 个诱饵。
# 山脉是**两种产出通吃**的：学院相邻山脉 +1 科技，圣地相邻山脉 +1 信仰（都是主要档）。
# 所以诱饵不分阵营，拆分预算的压力全部来自目标向量本身。
M_CLUSTER = [(0, 2), (0, 3), (1, 2), (-1, 3)]
M_BAITS = [(-3, 0), (-3, 3), (0, -3), (2, -2), (3, 0)]
M_MTN = [(-2, 0), (-2, 2), (1, -3), (3, -3), (2, 0)]


def m_board():
    # L-07/L-10 共用同一片地形；把可放置格设为草原丘陵，保证
    # L-10 的韩国书院候选格满足游戏本体的落位规则。
    return make((0, 0), mountains=M_MTN, hills=M_CLUSTER + M_BAITS,
                land=M_CLUSTER + M_BAITS)


mlevel("L-07", "两头顾", m_board(), [CAMPUS, HOLY, GOV, COMMERCIAL, THEATER], 5, "普通", "B+C",
       "科技与信仰同时达标。山脉两种产出通吃，所以诱饵好拿；但目标向量要求均衡，"
       "只靠诱饵凑不齐——必须在协同块里放市政广场同时喂学院和圣地。",
       ["科技", "信仰"])

mlevel("L-10", "反着来", m_board(), [CAMPUS, HOLY, GOV, COMMERCIAL, THEATER], 5, "普通", "B+C+E",
       "与 L-07 同一片地形，换韩国。书院要分开、圣地要抱团——**两种产出在同一张盘面上"
       "要求相反的结构**，这是本作最难的一关。",
       ["科技", "信仰"], civ="CIVILIZATION_KOREA", leader="LEADER_SEONDEOK")


# ══════════════════════════════════════════════════════════════════════
def terrain_key(board):
    """盘面的地形指纹（只含地形/地貌，不含区域）。对照关必须同地形。"""
    return tuple(sorted((p, t["地形"], t["地貌"]) for p, t in board.tiles.items()))


def yields_of(L):
    """这一关用哪些产出打分：单产出就一种，多产出是目标向量的全部分量。"""
    return list(L["targets"]) if "targets" in L else [YT]


def apply_plan(L, plan):
    """把 plan 放到 L 的盘面上、按 L 的文明求值，返回 L 的打分标量。

    单产出关卡＝该产出的总值；多产出关卡＝目标向量各分量之和（与 `三星阈值`
    同一把尺子，见 §7.4）。
    """
    b = L["board"]
    for p, t in b.tiles.items():
        if t["区域"]:
            b = b.copy_with(p, effective(R, t["区域"], L["civ"]))
    for p, d0 in plan:
        b = b.copy_with(p, effective(R, d0, L["civ"]))
    tot = eval_board(R, b, L["civ"])[0]
    return sum((tot.get(y, Fraction(0)) for y in yields_of(L)), Fraction(0))


relocation_level(next(L for L in LEVELS if L["lid"] == "L-08"))


def unlocked_for(L):
    """返回覆盖本关候选区域前置的最小科技 / 市政集合。"""
    techs, civics = set(), set()
    for raw_id in L["palette"] + [t["区域"] for t in L["board"].tiles.values()
                                  if t["区域"] and t["区域"] != CENTER]:
        row = R.districts.get(effective(R, raw_id, L["civ"]))
        if row is None:
            continue
        for item in (row.get("前置科技") or "").split("|"):
            if item and item != "无":
                techs.add(item)
        for item in (row.get("前置市政") or "").split("|"):
            if item and item != "无":
                civics.add(item)
    return (
        "|".join(sorted(techs)) or "无",
        "|".join(sorted(civics)) or "无",
    )


def cross_check():
    """交叉代入劣化（关卡设计.md §1.2）。

    把 A 文明的最优布局照搬给 B 文明，B 的得分必须严格低于 B 自己的最优；
    反向亦然。两边都劣化，才说明「最优布局的结构真的随文明改变」，
    而不只是数值高低不同。

    **只有 `关卡类别=对照` 的关卡受这条判据约束**（不通过则非零退出）。
    其他同地形不同文明的关卡对也一并报告，作为「文明有差异」的旁证。
    """
    ok = True
    pairs, seen = [], set()
    for A in LEVELS:
        for B in LEVELS:
            if A is B or (B["lid"], A["lid"]) in seen:
                continue
            if terrain_key(A["board"]) != terrain_key(B["board"]):
                continue
            seen.add((A["lid"], B["lid"]))
            pairs.append((A, B))
    for A, B in pairs:
        gated = "对照" in (A["kind"], B["kind"])
        if A["civ"] == B["civ"]:
            # 同地形同文明不构成对照。非对照关（例如两关教学关共用空盘面）属正常情况，
            # 不报告；对照关撞上这种情况才是错误。
            if gated:
                print("\n" + "=" * 70)
                print("❌ %s 与 %s 同地形但文明相同，对照不成立" % (A["lid"], B["lid"]))
                ok = False
            continue
        print("\n" + "=" * 70)
        print("【交叉代入%s】%s（%s） ↔ %s（%s）　同地形，预算 %d"
              % ("·判据" if gated else "·旁证",
                 A["lid"], A["civ"].replace("CIVILIZATION_", ""),
                 B["lid"], B["civ"].replace("CIVILIZATION_", ""), B["budget"]))
        for X, Y in ((A, B), (B, A)):
            plan = X["fr"][X["budget"]][1]
            # 比较完整布局，不能把迁移关的初始区域重复带入另一关。
            source = X.get("final", X["board"])
            fixed = [(p,t["区域"]) for p,t in source.tiles.items() if t["区域"] and t["区域"] != CENTER]
            layout = fixed if X.get("relocation") else fixed + plan
            empty = Board({p: dict(t, 区域=t["区域"] if t["区域"] == CENTER else None)
                           for p,t in Y["board"].tiles.items()})
            cross = apply_plan(dict(Y, board=empty), layout)
            drop = (Y["V"] - cross) / Y["V"] if Y["V"] else Fraction(0)
            good = cross < Y["V"]
            print("    %s 把 %s 的最优布局给 %s：%s（%s 自己的最优 %s，劣化 %.0f%%）"
                  % ("✅" if good else "❌", X["lid"],
                     Y["civ"].replace("CIVILIZATION_", ""),
                     fmt(cross), Y["lid"], fmt(Y["V"]), 100.0 * float(drop)))
            if not good and gated:
                ok = False
        def occupied(L):
            fixed = {p for p,t in L.get("final", L["board"]).tiles.items() if t["区域"] and t["区域"] != CENTER}
            return fixed | {p for p, _ in L["fr"][L["budget"]][1]}
        sa, sb = occupied(A), occupied(B)
        print("    两最优布局的格子交集：%s（越小越说明结构不同）"
              % (sorted(sa & sb) or "空集"))
    # 对照关必须真的找到了伙伴
    for L in LEVELS:
        if L["kind"] != "对照":
            continue
        if not any(L in (A, B) for A, B in pairs):
            print("\n❌ %s 是对照关，但没有同地形的对照对象" % L["lid"])
            ok = False
    return ok


# ══════════════════════════════════════════════════════════════════════
# 写表
def emit():
    lv_h = ["关卡id", "名称", "文明id", "领袖id", "已解锁科技", "已解锁市政",
            "城市中心坐标", "人口", "目标类型", "目标产出类型", "目标值",
            "约束类型", "约束值", "三星阈值", "二星阈值", "关卡类别", "母题",
            "贪心基线结果"]
    ti_h = ["关卡id", "坐标", "地形", "地貌", "资源", "自然奇观", "河流边",
            "初始区域", "初始建筑"]
    lv, ti = [], []
    skipped = []
    for L in LEVELS:
        # 不合格的关卡不入表。check_config 规则 14 也会拦（普通关的贪心基线
        # 必须严格小于目标值），这里提前挡掉，免得配置表进入已知非法状态。
        # 教学关与对照关豁免，各有自己的判据（关卡设计.md §1.1 / §1.2）。
        if L["kind"] == "普通" and not qualifies(L):
            skipped.append("%s（%s，母题 %s）：贪心已达成目标（%s ≥ %s）"
                           % (L["lid"], L["name"], L["motif"], fmt(L["G"]), fmt(L["T"])))
            continue
        center = [p for p, t in L["board"].tiles.items() if t["区域"] == CENTER][0]
        unlocked_techs, unlocked_civics = unlocked_for(L)
        # 人口配额采用 floor(人口 / 3) + 1；给本关最多可放置的预算留足
        # 专业化区域空间。挑战预算仍是独立的 Demo 操作预算。
        population = 12 if L.get("relocation") else max(4, 3 * (L["budget"] - 1))
        lv.append([L["lid"], L["name"], L["civ"], L["leader"],
                   unlocked_techs, unlocked_civics, "%d,%d" % center, population,
                   L["goal_kind"], L["goal_types"], L["goal_value"],
                   "迁址" if L.get("relocation") else "区域数", L["budget"],
                   fmt(L["star3"]), fmt(L["star2"]), L["kind"],
                   L["motif"], L["baseline"]])
        for p in sorted(L["board"].tiles):
            t = L["board"].tiles[p]
            ti.append([L["lid"], "%d,%d" % p, t["地形"], t["地貌"] or "无",
                       "无", "无", "无", t["区域"] or "无", "无"])
    if skipped:
        print("\n⚠️ 以下关卡不合格，未写入配置表：")
        for x in skipped:
            print("   " + x)
    emit_level_oracle()
    for name, head, rows in (("levels.csv", lv_h, lv), ("level_tiles.csv", ti_h, ti)):
        with io.open(str(OUT / name), "w", encoding="utf-8", newline="") as fh:
            w = csv.writer(fh, lineterminator="\n")
            w.writerow(head)
            for r in rows:
                w.writerow(r)
        print("\n写出 %s：%d 行" % (name, len(rows)))


def emit_level_oracle():
    """把每关的**最优布局**写成 fixture，供 TS 产品求值器对账。

    为什么要这一步：`levels.csv` 里只有三星阈值这个**数**，没有达到它的布局。
    于是那个数只有本脚本能验证 —— 一旦产品求值器算出别的结果，没人会发现。
    把布局也导出来，TS 侧就能独立重算一遍：**关卡表的阈值因此被两份实现共同背书。**
    """
    out = {"说明": "由 Tools/design_levels.py 导出，勿手改。每关一条：最优布局 + "
                   "它的产出，用于 TS 产品求值器与设计期原型对账。",
           "生成脚本": "Tools/design_levels.py",
           "cases": []}
    for L in LEVELS:
        if L["kind"] == "普通" and not qualifies(L):
            continue                      # 不合格的关卡不入表，也不进 fixture
        plan = L["fr"][L["budget"]][1]
        yields = sorted(L["targets"]) if "targets" in L else [YT]
        b = L.get("final", L["board"])
        for p, t in b.tiles.items():
            if t["区域"]:
                b = b.copy_with(p, effective(R, t["区域"], L["civ"]))
        for p, d0 in plan:
            b = b.copy_with(p, effective(R, d0, L["civ"]))
        tot = eval_board(R, b, L["civ"])[0]
        out["cases"].append({
            "关卡id": L["lid"], "名称": L["name"], "文明": L["civ"],
            "预算": L["budget"], "目标产出": yields,
            "最优布局": [{"坐标": "%d,%d" % p, "区域": d0} for p, d0 in plan],
            "最优产出": dict((y, fmt(tot.get(y, Fraction(0)))) for y in yields),
            "三星阈值": fmt(L["star3"]),
            "地块": dict(("%d,%d" % q,
                          dict((k, v) for k, v in t.items() if v is not None))
                         for q, t in sorted(L["board"].tiles.items())),
        })
    path = OUT.parent / "tests" / "fixtures" / "levels_oracle.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    with io.open(str(path), "w", encoding="utf-8", newline="\n") as fh:
        json.dump(out, fh, ensure_ascii=False, indent=1, sort_keys=False)
        fh.write("\n")
    print("\n写出 tests/fixtures/levels_oracle.json：%d 关的最优布局"
          % len(out["cases"]))


if __name__ == "__main__":
    ok = cross_check()
    emit()
    if not ok:
        print("\n❌ 对照关的交叉代入判据未通过（关卡设计.md §1.2）")
        sys.exit(1)
