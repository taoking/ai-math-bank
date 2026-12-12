import katex from 'katex'
import { describe, expect, it } from 'vitest'
import { normalizeLatex } from '../src/shared/question'

const tex = String.raw

describe('normalizeLatex', () => {
  it.each([
    ['≌≅⊥⟂°∠△∥∽', tex`\cong\cong\perp\perp^{\circ}\angle\triangle\parallel\backsim`],
    ['AB∥CD∥EF', tex`AB\parallel CD\parallel EF`],
    [tex`l_1\Vert l_2\Vert l_3`, tex`l_1\parallel l_2\parallel l_3`],
    [tex`\Vert x\Vert=1,AB∥CD`, tex`\Vert x\Vert=1,AB\parallel CD`],
    [tex`\Vert AB\Vert CD\Vert EF`, tex`\Vert AB\Vert CD\parallel EF`],
    [tex`AB\Vert CD + x\cdot\Vert EF\Vert^2 GH\Vert IJ`, tex`AB\parallel CD + x\cdot\Vert EF\Vert^2 GH\parallel IJ`],
    [tex`∥AB∥ CD+EF∥GH`, tex`\Vert AB\Vert CD+EF\parallel GH`],
    [tex`\frac\pi2`, tex`\frac{\pi}{2}`],
    [tex`\Vert v\Vert+AB\Vert CD`, tex`\Vert v\Vert+AB\parallel CD`],
    [tex`\frac1Δ+\fracΔ2`, tex`\frac{1}{\Delta}+\frac{\Delta}{2}`],
    [tex`\frac{\frac1Δ}{\fracΔ2}`, tex`\frac{\frac{1}{\Delta}}{\frac{\Delta}{2}}`],
    [tex`Δ\bot l`, tex`\Delta\bot l`],
    [tex`\overline{AB}\bot\overline{CD}`, tex`\overline{AB}\perp\overline{CD}`],
    ['a∥b,b∥c', tex`a\parallel b,b\parallel c`],
    ['∠ABC=30°', tex`\angle ABC=30^{\circ}`],
    ['△ABC≌△DEF∽△XYZ', tex`\triangle ABC\cong\triangle DEF\backsim\triangle XYZ`],
    [tex`AB\bot CD`, tex`AB\perp CD`],
    [tex`l_{1}\Vert l_2`, tex`l_{1}\parallel l_2`],
    [tex`AB∥CD`, tex`AB\parallel CD`],
    [tex`\overline{AB}∥\overline{CD}∥\overline{EF}`, tex`\overline{AB}\parallel\overline{CD}\parallel\overline{EF}`],
    [tex`\overline{AB}∥\overline{CD},\overline{EF}∥\overline{GH}`, tex`\overline{AB}\parallel\overline{CD},\overline{EF}\parallel\overline{GH}`],
    [tex`\Vert\overrightarrow{AB}\Vert \vec{CD}∥\overleftarrow{EF}`, tex`\Vert\overrightarrow{AB}\Vert \vec{CD}\parallel\overleftarrow{EF}`],
    ['∥', tex`\parallel`],
    [tex`∥x∥`, tex`\Vert x\Vert`],
    [tex`\left∥x\right∥`, tex`\left\Vert x\right\Vert`],
    [tex`Δ=b^2-4ac`, tex`\Delta=b^2-4ac`],
    [tex`ΔA_1B_{2}C'≅\Delta ABC`, tex`\triangle A_1B_{2}C'\cong\triangle ABC`],
    [tex`ΔABCD`, tex`\Delta ABCD`],
    [tex`\bigtriangleup ABC ≌ \bigtriangleup DEF`, tex`\triangle ABC \cong \triangle DEF`],
    [tex`\widehat{AB}`, tex`\overset{\frown}{AB}`],
    [tex`\frac12+\dfrac x2+\tfrac{12}y`, tex`\frac{1}{2}+\dfrac{x}{2}+\tfrac{12}{y}`],
    [tex`\frac{\frac12}{\frac{1}{\dfrac34}}`, tex`\frac{\frac{1}{2}}{\frac{1}{\dfrac{3}{4}}}`],
    [tex`\frac{\sqrt{49}}x`, tex`\frac{\sqrt{49}}{x}`],
    [tex`30\degree+60^\circ+90^{°}+12^{∘}`, tex`30^{\circ}+60^{\circ}+90^{\circ}+12^{\circ}`],
    [tex`\angle AOB = 35^{\text{°}}12'5^{''}`, tex`\angle AOB = 35^{\circ}12^{\prime}5^{\prime\prime}`],
    ['35°12′5″', tex`35^{\circ}12^{\prime}5^{\prime\prime}`],
    [tex`\left\{ \begin{matrix}
2x + y = 7 \\
x - y = 2
\end{matrix} \right.\ `, tex`\begin{cases}
2x + y = 7 \\
x - y = 2
\end{cases}`],
    [tex`\left\{\begin{matrix}x>0\\\frac12 x\leq 5\end{matrix}\right.`, tex`\begin{cases}x>0\\\frac{1}{2} x\leq 5\end{cases}`]
  ])('normalizes %s and is idempotent', (source, expected) => {
    const result = normalizeLatex(source)
    expect(result.latex).toBe(expected)
    expect(normalizeLatex(result.latex).latex).toBe(expected)
    expect(() => katex.renderToString(result.latex, { strict: 'error' })).not.toThrow()
  })

  it.each([
    tex`\Delta = 0`, tex`\bot`, tex`\bot \lor P`, tex`P\Rightarrow\bot`, tex`A\bigtriangleup B`,
    tex`\Vert(x,y)\Vert`, tex`a\Vert x\Vert b`,
    tex`\left\Vert a\right\Vert`, tex`\Vert x\Vert + \Vert y\Vert`, tex`2\Vert x\Vert y`,
    tex`\Vert AB\Vert CD`, tex`x+\Vert AB\Vert CD`, tex`a\Vert AB\Vert CD`,
    tex`x\Vert`, tex`\Vert x`, tex`\Vert AB\Vert^{2}\cdot CD`,
    tex`\left\|a\right\|`, tex`\hat{AB}+\widehat{x}+\widehat{X+Y}`, tex`\overset{\frown}{AB}`,
    tex`\begin{matrix}a&b\\c&d\end{matrix}`,
    tex`\left\{\begin{matrix}x\\y\end{matrix}\right.`,
    tex`\left\{\begin{matrix}x&=1\\y&=2\end{matrix}\right.`,
    tex`f''(x)+A'+B^{\prime}`, tex`f\circ g`, tex`\text{30° \{AB\} {Δ}}+\operatorname{angle}`,
    tex`\frac{1}{2} % 30°`
  ])('leaves %s intact', source => {
    const result = normalizeLatex(source)
    expect(result.latex).toBe(source)
    expect(normalizeLatex(result.latex)).toEqual(result)
  })

  it.each([tex`\degreeC`, tex`\bottle`, tex`\Vertically`, tex`\foo{ΔABC}`, tex`\frac{1`, tex`\frac1`, tex`a∥x∥b`])(
    'keeps %s with a warning',
    source => {
      const { latex, warnings } = normalizeLatex(source)
      expect(latex).toBe(source)
      expect(warnings.length).toBeGreaterThan(0)
    }
  )
})
