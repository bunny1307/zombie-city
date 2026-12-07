export const ASSET_CREDITS: string[] = [
  '"House with interior" (https://skfb.ly/6ZsDv) by vikista is licensed under Creative Commons Attribution (http://creativecommons.org/licenses/by/4.0/).',
  '"Realistic House (With Interior)" (https://skfb.ly/pGLG8) by Blender Studio™ is licensed under Creative Commons Attribution (http://creativecommons.org/licenses/by/4.0/).',
  '"Pack - Low Poly - 22 Building [ Interior ]" (https://skfb.ly/ospQ7) by Islide is licensed under Creative Commons Attribution (http://creativecommons.org/licenses/by/4.0/).',
  '"Paintings and Posters Collection - Game Ready" (https://skfb.ly/pNvtn) by Melon Polygons is licensed under Creative Commons Attribution (http://creativecommons.org/licenses/by/4.0/).',
  '"WW2 Low Poly Weapons Pack" (https://skfb.ly/otwvQ) by J.AkioHonda is licensed under Creative Commons Attribution (http://creativecommons.org/licenses/by/4.0/).',
  '"Low Poly Apache Gunship" (https://skfb.ly/6uKJq) by Duane\'s Mind is licensed under Creative Commons Attribution (http://creativecommons.org/licenses/by/4.0/).',
  '"Tank Low-Poly # 2" (https://skfb.ly/oEHOR) by Sidra is licensed under Creative Commons Attribution (http://creativecommons.org/licenses/by/4.0/).',
  '"Low Poly Humvee FREE" (https://skfb.ly/oxP86) by MadTrollStudio is licensed under Creative Commons Attribution (http://creativecommons.org/licenses/by/4.0/).',
  '"Soviet Army Wooden Box for Weapons low poly" (https://skfb.ly/pDTGx) by excellenthe is licensed under Creative Commons Attribution (http://creativecommons.org/licenses/by/4.0/).',
  '"Low-poly army box" (https://skfb.ly/ovxw6) by ursvamp_3d is licensed under Creative Commons Attribution (http://creativecommons.org/licenses/by/4.0/).',
  '"Negotiator \'80 Cop Cruiser - Low poly model" (https://skfb.ly/pAN9t) by Daniel Zhabotinsky is licensed under Creative Commons Attribution (http://creativecommons.org/licenses/by/4.0/).',
  '"Military Man - Army Man Soldier" (https://skfb.ly/ov7PU) by TimeSquadStudios is licensed under Creative Commons Attribution (http://creativecommons.org/licenses/by/4.0/).',
  '"oak trees" (https://skfb.ly/6TGAC) by DJMaesen is licensed under Creative Commons Attribution (http://creativecommons.org/licenses/by/4.0/).',
  '"Trees" (https://skfb.ly/6AppI) by DJMaesen is licensed under Creative Commons Attribution (http://creativecommons.org/licenses/by/4.0/).',
  '"Trees Low Poly" (https://skfb.ly/6YpAS) by Igor_K. is licensed under Creative Commons Attribution (http://creativecommons.org/licenses/by/4.0/).',
  '"Grass" (https://skfb.ly/p6tJE) by Cosmic_dust is licensed under Creative Commons Attribution (http://creativecommons.org/licenses/by/4.0/).',
  '"Lamp_02 lowpoly" () by chris_models is licensed under Creative Commons Attribution (http://creativecommons.org/licenses/by/4.0/).',
  '"Stones And Grass" (https://skfb.ly/6WBYM) by grewe.juergen is licensed under Creative Commons Attribution (http://creativecommons.org/licenses/by/4.0/).',
  '"Food: fish, chicken, meat.(3d models low poly)" (https://skfb.ly/oOY7A) by ToxaGrom is licensed under Creative Commons Attribution (http://creativecommons.org/licenses/by/4.0/).',
  '"Medicine Pot LowPolly" (https://skfb.ly/6Txro) by Gabriel Tarzia is licensed under Creative Commons Attribution (http://creativecommons.org/licenses/by/4.0/).',
  '"Barrier_Bloody" (https://skfb.ly/ovnTH) by LuthBird1 is licensed under Creative Commons Attribution (http://creativecommons.org/licenses/by/4.0/).',
  '"Zombie" (https://skfb.ly/6zttp) by Grim Greg is licensed under Creative Commons Attribution (http://creativecommons.org/licenses/by/4.0/).',
  '"Torch" (https://skfb.ly/o6TMT) by 1022314 is licensed under Creative Commons Attribution (http://creativecommons.org/licenses/by/4.0/).',
  '"Lens With Blendshapes" (https://skfb.ly/pCyuF) by OUTER_Eclipse is licensed under Creative Commons Attribution (http://creativecommons.org/licenses/by/4.0/).',
  '"Sci-Fi Sniper Gun Low Poly" (https://skfb.ly/6SUYE) by shkyo30 is licensed under Creative Commons Attribution (http://creativecommons.org/licenses/by/4.0/).',
  '"tall lamp 2" (https://skfb.ly/psBY8) by xoesmond is licensed under Creative Commons Attribution (http://creativecommons.org/licenses/by/4.0/).',
  '"Ruins on the top of a hill" (https://skfb.ly/on6AK) by Katerina Kostaki is licensed under Creative Commons Attribution (http://creativecommons.org/licenses/by/4.0/).',
  '"zombie monster slasher necromorph" (https://skfb.ly/oDINK) by wojciechmiedziocha is licensed under Creative Commons Attribution (http://creativecommons.org/licenses/by/4.0/).',
  '"Demon" (https://skfb.ly/6TsKR) by sanyaork is licensed under Creative Commons Attribution (http://creativecommons.org/licenses/by/4.0/).',
  '"Gradient Fantasy Sword" (https://skfb.ly/pzyRN) by Mikołaj Michalak (Nillusion) is licensed under Creative Commons Attribution (http://creativecommons.org/licenses/by/4.0/).',
  '"Ammo box 5.56x45" (https://skfb.ly/o7NXS) by Nicolas Brum is licensed under Creative Commons Attribution (http://creativecommons.org/licenses/by/4.0/).',
  '"Ammo Box" (https://skfb.ly/6y8sF) by CG Buzz is licensed under Creative Commons Attribution (http://creativecommons.org/licenses/by/4.0/).',
  '"Ammo box Remington XLEANBORE 45 ACP" (https://skfb.ly/oqOJA) by Y2JHBK is licensed under Creative Commons Attribution (http://creativecommons.org/licenses/by/4.0/).',
  '"ANIME VFX" () by Speedy BOY is licensed under Creative Commons Attribution (http://creativecommons.org/licenses/by/4.0/).',
  '"Coins" (https://skfb.ly/6SusA) by Kirill1991 is licensed under Creative Commons Attribution (http://creativecommons.org/licenses/by/4.0/).'
];

export function renderCreditsList() {
  const container = document.getElementById('credits-scroll-list');
  if (!container || container.childElementCount > 0) return;
  ASSET_CREDITS.forEach((line, idx) => {
    const art = document.createElement('article');
    art.className = 'credit-entry';
    const tag = document.createElement('span');
    tag.className = 'credit-index';
    tag.textContent = `ASSET // ${String(idx + 1).padStart(2, '0')}`;
    const p = document.createElement('p');
    p.className = 'credit-line';
    p.textContent = line;
    art.append(tag, p);
    container.appendChild(art);
  });
}
