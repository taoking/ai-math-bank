/*
 * Prototype mock data. Questions are transcribed from
 * samples/7期中药卷--2026年.pdf (pages 1, 2, 13, 14) unless marked as
 * manual demo items. Inline math uses $...$, a blank line uses ___.
 */
(function () {
  'use strict';

  const GRADES = ['七上', '七下', '八上', '八下', '九上', '九下', '中考'];
  const TYPES = ['选择', '填空', '解答', '判断', '其他'];
  const DIFFICULTIES = ['易', '较易', '中', '较难', '难'];

  // Textbook > volume > chapter > section (PEP 2024). Only grade 7 is filled in;
  // later volumes are placeholders until the real catalog is imported.
  const CHAPTERS = {
    id: 'pep', name: '人教版（2024）', children: [
      { id: '7a', name: '七年级上册', children: [
        { id: '7a-1', name: '第一章 有理数', children: [
          { id: '7a-1-1', name: '1.1 正数和负数' },
          { id: '7a-1-2', name: '1.2 有理数及其大小比较' },
        ] },
        { id: '7a-2', name: '第二章 有理数的运算', children: [
          { id: '7a-2-1', name: '2.1 有理数的加法与减法' },
          { id: '7a-2-2', name: '2.2 有理数的乘法与除法' },
          { id: '7a-2-3', name: '2.3 有理数的乘方' },
        ] },
        { id: '7a-3', name: '第三章 代数式', children: [
          { id: '7a-3-1', name: '3.1 列代数式表示数量关系' },
          { id: '7a-3-2', name: '3.2 代数式的值' },
        ] },
        { id: '7a-4', name: '第四章 整式的加减', children: [
          { id: '7a-4-1', name: '4.1 整式' },
          { id: '7a-4-2', name: '4.2 整式的加法与减法' },
        ] },
        { id: '7a-5', name: '第五章 一元一次方程', children: [
          { id: '7a-5-1', name: '5.1 方程' },
          { id: '7a-5-2', name: '5.2 解一元一次方程' },
          { id: '7a-5-3', name: '5.3 实际问题与一元一次方程' },
        ] },
        { id: '7a-6', name: '第六章 几何图形初步', children: [
          { id: '7a-6-1', name: '6.1 几何图形' },
          { id: '7a-6-2', name: '6.2 直线、射线、线段' },
          { id: '7a-6-3', name: '6.3 角' },
        ] },
      ] },
      { id: '7b', name: '七年级下册', children: [
        { id: '7b-7', name: '第七章 相交线与平行线' },
        { id: '7b-8', name: '第八章 实数' },
        { id: '7b-9', name: '第九章 平面直角坐标系' },
        { id: '7b-10', name: '第十章 二元一次方程组' },
        { id: '7b-11', name: '第十一章 不等式与不等式组' },
        { id: '7b-12', name: '第十二章 数据的收集、整理与描述' },
      ] },
      { id: '8a', name: '八年级上册', children: [] },
      { id: '8b', name: '八年级下册', children: [] },
      { id: '9a', name: '九年级上册', children: [] },
      { id: '9b', name: '九年级下册', children: [] },
    ],
  };

  const TAGS = ['绝对值', '非负性', '数轴', '分类讨论', '比较大小', '化简绝对值',
    '规律探究', '列代数式', '有理数运算', '乘方', '多项式', '化简求值', '易错题'];

  const SAMPLE = '7期中药卷--2026年.pdf';
  const R = String.raw;

  const QUESTIONS = [
    { id: 'q01', type: '填空', difficulty: 2, grades: ['七上'], chapters: ['7a-1-2'],
      tags: ['绝对值', '分类讨论'], sourceMark: '【18年附中期中】', sourcePage: 1,
      createdAt: '2026-12-09 16:12', lastUsedAt: '2026-12-09', usedCount: 2,
      stem: [R`若 $|x-1|=3$，则 $x=$___．`] },

    { id: 'q02', type: '填空', difficulty: 2, grades: ['七上'], chapters: ['7a-1-2'],
      tags: ['绝对值', '分类讨论'], sourceMark: '【21年三中期中】', sourcePage: 1,
      createdAt: '2026-12-09 16:12', lastUsedAt: null, usedCount: 0,
      stem: [R`若 $|a+5|=7$，则 $a=$___．`] },

    { id: 'q03', type: '选择', difficulty: 3, grades: ['七上'], chapters: ['7a-1-2'],
      tags: ['绝对值'], sourceMark: '【18年三中期中】', sourcePage: 1,
      createdAt: '2026-12-09 16:13', lastUsedAt: '2026-12-09', usedCount: 1,
      stem: [R`若 $|a+b|=-(a+b)$，下列结论正确的是（　　）`],
      options: [R`$a+b\le 0$`, R`$a+b<0$`, R`$a+b=0$`, R`$a+b>0$`] },

    { id: 'q04', type: '选择', difficulty: 3, grades: ['七上'], chapters: ['7a-1-2'],
      tags: ['绝对值', '易错题'], sourceMark: '【17年三中期中】', sourcePage: 1,
      createdAt: '2026-12-09 16:13', lastUsedAt: null, usedCount: 0,
      stem: [R`若 $x<0$，则 $\dfrac{x+|x|}{3x}$ 的值是（　　）`],
      options: [R`$\dfrac{2}{3}$`, R`$-\dfrac{2}{3}$`, R`$0$`, R`$-\dfrac{3}{2}$`] },

    { id: 'q05', type: '填空', difficulty: 3, grades: ['七上'], chapters: ['7a-1-2', '7a-2-3'],
      tags: ['非负性', '乘方'], sourceMark: '【17年三中期中】', sourcePage: 1,
      createdAt: '2026-12-09 16:14', lastUsedAt: '2026-12-02', usedCount: 3,
      stem: [R`若 $|3a+2b|+(b-3)^2=0$，则 $a^b=$___．`] },

    { id: 'q06', type: '填空', difficulty: 3, grades: ['七上'], chapters: ['7a-1-2', '7a-2-3'],
      tags: ['非负性', '乘方'], sourceMark: '【18年附中期中】', sourcePage: 1,
      createdAt: '2026-12-09 16:14', lastUsedAt: null, usedCount: 0,
      stem: [R`若 $|a-2|+(b-3)^2=0$，则 $a^b-b^a$ 的值为___．`] },

    { id: 'q07', type: '选择', difficulty: 2, grades: ['七上'], chapters: ['7a-1-2', '7a-2-3'],
      tags: ['非负性'], sourceMark: '【18年三中期中】', sourcePage: 1,
      createdAt: '2026-12-09 16:15', lastUsedAt: '2026-12-09', usedCount: 1,
      stem: [R`若 $(x+2)^2+|y-3|=0$，则 $x^y$ 的值为（　　）`],
      options: [R`$6$`, R`$-6$`, R`$8$`, R`$-8$`] },

    { id: 'q08', type: '填空', difficulty: 2, grades: ['七上'], chapters: ['7a-1-2', '7a-2-3'],
      tags: ['非负性'], sourceMark: '【19年三中期中】', sourcePage: 1,
      createdAt: '2026-12-09 16:15', lastUsedAt: null, usedCount: 0,
      stem: [R`若 $|a+2|+(b-1)^2=0$，则 $2b-a=$___．`] },

    { id: 'q09', type: '填空', difficulty: 3, grades: ['七上'], chapters: ['7a-1-2'],
      tags: ['比较大小', '易错题'], sourceMark: '【18年三中期中】', sourcePage: 1,
      createdAt: '2026-12-09 16:16', lastUsedAt: null, usedCount: 0,
      stem: [R`若 $0<a<1$，则 $a$，$a^2$，$\dfrac{1}{a}$ 大小关系是___．`] },

    { id: 'q10', type: '选择', difficulty: 3, grades: ['七上'], chapters: ['7a-1-2'],
      tags: ['数轴'], sourceMark: '【17年三中期中】', sourcePage: 2,
      createdAt: '2026-12-09 16:18', lastUsedAt: '2026-11-30', usedCount: 2,
      stem: [R`$a$，$b$，$c$ 三个数在数轴上的位置如图，则下列结论错误的是（　　）`],
      options: [R`$a+b<0$`, R`$a+c<0$`, R`$a-b>0$`, R`$b-c<0$`],
      figure: { kind: 'numberline', min: -4, max: 3,
        points: [{ x: -3.3, top: 'a' }, { x: -2.6, top: 'b' }, { x: 0, bottom: '0', tick: true }, { x: 1.6, top: 'c' }] } },

    { id: 'q11', type: '选择', difficulty: 2, grades: ['七上'], chapters: ['7a-1-2'],
      tags: ['数轴', '绝对值'], sourceMark: '【18年三中期中】', sourcePage: 2,
      createdAt: '2026-12-09 16:18', lastUsedAt: null, usedCount: 0,
      stem: [R`如图，数轴上 $A$、$B$ 对应有理数分别为 $a$、$b$，下列说法正确的是（　　）`],
      options: [R`$ab>0$`, R`$a+b>0$`, R`$|a|-|b|<0$`, R`$a-b<0$`],
      figure: { kind: 'numberline', min: -3, max: 3,
        points: [{ x: -1.8, top: 'a', bottom: 'A' }, { x: 0, bottom: '0' }, { x: 1.5, top: 'b', bottom: 'B' }] } },

    { id: 'q12', type: '解答', difficulty: 4, grades: ['七上'], chapters: ['7a-1-2'],
      tags: ['数轴', '化简绝对值'], sourceMark: '【17年三中期中】', sourcePage: 2,
      createdAt: '2026-12-09 16:19', lastUsedAt: '2026-12-09', usedCount: 1, score: 6,
      stem: [R`已知有理数 $a$、$b$、$c$ 在数轴上的位置如图所示，试化简 $|a|-|a+b|+|c-a|+|b+c|$．`],
      figure: { kind: 'numberline', min: -4, max: 3,
        points: [{ x: -3.4, bottom: 'a' }, { x: -2.2, bottom: 'b' }, { x: 0, bottom: '0' }, { x: 1.3, bottom: 'c' }] } },

    { id: 'q13', type: '解答', difficulty: 5, grades: ['七上'], chapters: ['7a-1-2'],
      tags: ['数轴', '化简绝对值', '分类讨论'], sourceMark: '【18年附中期中】', sourcePage: 2,
      createdAt: '2026-12-09 16:20', lastUsedAt: null, usedCount: 0, score: 8,
      stem: [R`如图，$a$，$b$，$c$ 对应的数如图所示，且 $|a|=|c|$．`],
      subs: [
        { label: '①', lines: [R`确定符号：$a$___$0$；$c$___$0$；$a+c$___$0$；$a-b$___$0$．`] },
        { label: '②', lines: [R`化简：$|b|+|c|-|a|$；`] },
        { label: '③', lines: [R`化简：$|a|+|a+c|-|a-c|$．`] },
      ],
      figure: { kind: 'numberline', min: -4, max: 3,
        points: [{ x: -3.2, bottom: 'b' }, { x: -1.4, bottom: 'a' }, { x: 0, bottom: '0' }, { x: 1.4, bottom: 'c' }] } },

    { id: 'q14', type: '选择', difficulty: 3, grades: ['七上'], chapters: ['7a-3-1'],
      tags: ['规律探究', '列代数式'], sourceMark: null, sourcePage: 13,
      createdAt: '2026-12-08 11:40', lastUsedAt: null, usedCount: 0,
      stem: [R`一种塑料杯子的高度是 $10\,\text{cm}$，2 个以及 3 个这种杯子叠放在一起的高度如图所示，则 $n$ 个这种杯子叠放在一起的高度是（　　）`],
      options: [R`$(2n+8)\,\text{cm}$`, R`$(5n+3)\,\text{cm}$`, R`$(3n+7)\,\text{cm}$`, R`$(3n+10)\,\text{cm}$`],
      figure: { kind: 'cups' } },

    { id: 'q15', type: '选择', difficulty: 5, grades: ['七上'], chapters: ['7a-3-2', '7a-1-2'],
      tags: ['绝对值', '规律探究'], sourceMark: null, sourcePage: 13,
      createdAt: '2026-12-08 11:40', lastUsedAt: null, usedCount: 0,
      stem: [R`将 1，2，3，4，…，60 这 60 个自然数，任意分成 30 组，每组两个数，将每组的两个数中的任意一个数记做 $a$，另一个数记做 $b$，代入代数式 $\dfrac{1}{2}(|a-b|+a+b)$ 中进行计算，求出结果，30 组分别代入后可求出 30 个结果，则这 30 个值的和的最大值是（　　）`],
      options: ['1365', '1565', '1735', '1830'] },

    { id: 'q16', type: '填空', difficulty: 1, grades: ['七上'], chapters: ['7a-2-3'],
      tags: ['乘方', '易错题'], sourceMark: null, sourcePage: 13,
      createdAt: '2026-12-08 11:41', lastUsedAt: '2026-12-09', usedCount: 4,
      stem: [R`在 $(-9)^3$ 中，底数是___．`] },

    { id: 'q17', type: '填空', difficulty: 1, grades: ['七上'], chapters: ['7a-3-1'],
      tags: ['列代数式'], sourceMark: null, sourcePage: 13,
      createdAt: '2026-12-08 11:41', lastUsedAt: null, usedCount: 0,
      stem: [R`用式子表示“$a$ 的相反数与 $b\,(b\ne 0)$ 的倒数的和”：___．`] },

    { id: 'q18', type: '填空', difficulty: 2, grades: ['七上'], chapters: ['7a-1-1'],
      tags: ['有理数运算'], sourceMark: null, sourcePage: 13,
      createdAt: '2026-12-08 11:42', lastUsedAt: null, usedCount: 0,
      stem: [R`某检修小组从 $A$ 地出发，在东西方向的马路上检修线路，若规定在甲地东侧记为正，在甲地西侧记为负，检修小组出发点位置记为 $0$．该检修小组先向东行驶了 $800\,\text{m}$，再向西行驶了 $1.2\,\text{km}$，则最后的位置记作___$\text{km}$．`] },

    { id: 'q19', type: '填空', difficulty: 4, grades: ['七上'], chapters: ['7a-3-1'],
      tags: ['列代数式'], sourceMark: null, sourcePage: 13,
      createdAt: '2026-12-08 11:42', lastUsedAt: null, usedCount: 0,
      stem: [R`现有 1 张大长方形和 3 张相同的小长方形卡片，按如图所示的两种方式摆放，则小长方形的长与宽的差是___（用含 $a$，$b$ 的式子表示）．`],
      figure: { kind: 'cards' } },

    { id: 'q20', type: '解答', difficulty: 3, grades: ['七上'], chapters: ['7a-2-1', '7a-2-2', '7a-2-3'],
      tags: ['有理数运算'], sourceMark: null, sourcePage: 13,
      createdAt: '2026-12-08 11:43', lastUsedAt: '2026-12-09', usedCount: 2, score: 6,
      stem: ['计算：'],
      subs: [
        { label: '(1)', lines: [R`$\left(-\dfrac{1}{3}\right)\times|-9|-(-6)+7-(+5)$；`] },
        { label: '(2)', lines: [R`$\left(\dfrac{1}{2}-\dfrac{5}{8}+\dfrac{3}{4}\right)\div\left(-\dfrac{1}{4}\right)^3$．`] },
      ] },

    { id: 'q21', type: '解答', difficulty: 2, grades: ['七上'], chapters: ['7a-1-1', '7a-1-2'],
      tags: ['比较大小'], sourceMark: null, sourcePage: 14,
      createdAt: '2026-12-08 11:44', lastUsedAt: null, usedCount: 0, score: 5,
      stem: [R`已知有理数 $+5,\ -\dfrac{1}{8},\ -29,\ 0,\ \dfrac{24}{7},\ |-0.33|,\ -2.6$：`],
      subs: [
        { label: '(1)', lines: ['把上面的有理数填在相应的大括号里（将各数用逗号分开）：',
          '①整数｛______…｝；', '②非负数｛______…｝；', '③负分数｛______…｝．'] },
        { label: '(2)', lines: [R`将上面的整数按从小到大的顺序排列，并用“$<$”号连接．`] },
      ] },

    { id: 'q22', type: '解答', difficulty: 4, grades: ['七上'], chapters: ['7a-4-1'],
      tags: ['多项式'], sourceMark: null, sourcePage: 14,
      createdAt: '2026-12-08 11:45', lastUsedAt: null, usedCount: 0, score: 8,
      stem: [R`已知关于 $x$、$y$ 的多项式 $2x^ny-5+(a+b)xy+(m-1)x^2y$ 的次数为 $4$，这个多项式有三个项，其中三次项系数为 $4$．`],
      subs: [
        { label: '(1)', lines: [R`分别求出 $m$、$n$、$a+b$ 的值．`] },
        { label: '(2)', lines: [R`在（1）的条件下，将该多项式的各项按照字母 $x$ 的指数从小到大（升幂）的顺序排列．`] },
      ] },

    { id: 'q23', type: '解答', difficulty: 3, grades: ['七上'], chapters: ['7a-4-2'],
      tags: ['化简求值'], sourceMark: null, sourcePage: 14,
      createdAt: '2026-12-08 11:46', lastUsedAt: '2026-12-09', usedCount: 1, score: 6,
      stem: [R`先化简，再求值：$3x^2y-\left[4xy-2\left(2xy-\dfrac{3}{2}x^2y\right)+x^2y^2\right]$，其中 $x$ 是绝对值最小的负整数，$y$ 与 $\dfrac{1}{3}$ 互为倒数．`] },

    // Manual demo items (not from the sample) to show 2-column and 1-column option layouts.
    { id: 'q24', type: '选择', difficulty: 2, grades: ['七上'], chapters: ['7a-1-1', '7a-1-2'],
      tags: ['易错题'], sourceMark: '【自编】', sourceFile: '手动录入', sourcePage: null,
      createdAt: '2026-12-05 09:05', lastUsedAt: null, usedCount: 0,
      stem: ['下列说法中，正确的是（　　）'],
      options: [R`$0$ 既不是正数，也不是负数`, '绝对值等于它本身的数一定是正数',
        '有理数分为正有理数和负有理数', '一个数的相反数一定比它本身小'] },

    { id: 'q25', type: '选择', difficulty: 3, grades: ['七上', '中考'], chapters: ['7a-1-2'],
      tags: ['数轴'], sourceMark: '【自编】', sourceFile: '手动录入', sourcePage: null,
      createdAt: '2026-12-05 09:08', lastUsedAt: null, usedCount: 0,
      stem: [R`关于数轴上表示 $-3$ 和 $5$ 的两个点，下列说法正确的是（　　）`],
      options: [
        R`这两个点之间的距离是 $2$，并且这两个点正中间的那个点表示的数是 $1$`,
        R`这两个点之间的距离是 $8$，并且这两个点正中间的那个点表示的数是 $1$`,
        R`这两个点之间的距离是 $8$，并且这两个点正中间的那个点表示的数是 $4$`,
        R`这两个点到原点的距离相等，所以这两个点正中间的那个点就是原点`,
      ] },
  ];

  QUESTIONS.forEach(function (q) {
    if (!q.sourceFile) q.sourceFile = SAMPLE;
  });

  window.MOCK = { GRADES: GRADES, TYPES: TYPES, DIFFICULTIES: DIFFICULTIES,
    CHAPTERS: CHAPTERS, TAGS: TAGS, QUESTIONS: QUESTIONS };
})();
