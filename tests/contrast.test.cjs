const {test}=require('node:test');
const assert=require('node:assert/strict');
test('contrast calculations, auto-correction, palette validation',async()=>{
  const {contrastRatio,readableOn,ensureContrast,customTokens,validatePalette}=await import('../client-react/src/contrast.js');
  assert.equal(contrastRatio('#ffffff','#000000'),21);
  assert.equal(contrastRatio('#ffffff','#ffffff'),1);
  for(const bg of ['#000000','#ffffff','#757575','#6a027d','#ffd7da']){
    assert.ok(contrastRatio(readableOn(bg),bg)>=4.5);
    assert.ok(contrastRatio(ensureContrast('#736473',bg),bg)>=4.5);
  }
  const p=validatePalette({text:'oops',background:'#111111'});
  const tokens=customTokens(p);
  assert.ok(contrastRatio(tokens['on-background'],tokens.background)>=4.5);
  assert.ok(contrastRatio(tokens['on-surface'],tokens.surface)>=4.5);
});
