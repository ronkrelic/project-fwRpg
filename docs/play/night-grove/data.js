/**
 * Night Grove is authored example content, NOT framework defaults or canon.
 * Change these data recipes, spawn points, profiles and graph to make a new demo.
 * Units: positions in world units, durations in milliseconds, vitals in pool units.
 */
const piece=(id,geometry,args,position,color,scale=[1,1,1],rotation=[0,0,0])=>({id,geometry,args,position,color,scale,rotation});
const exits=[
  {next:'watch',conditions:[{type:'flag',flag:'hasTarget',value:false}]},
  {next:'strike',conditions:[{type:'statAtMost',stat:'targetDistance',value:1.2}]},
  {next:'approach',conditions:[{type:'flag',flag:'hasTarget'}]}
];
export const GROVE={
  title:'Night Grove', tick:100, stride:.28,
  vital:{key:'vital',name:'Vital',stat:'capacity'},
  capacity:{key:'capacity',name:'Capacity',base:20},
  attacks:{touch:{damage:3,range:1.3,cooldown:1400}},
  player:{kind:'traveler',controller:'player',position:{x:0,y:0,z:3},speed:2.8},
  npc:{kind:'keeper',controller:'keeper',position:{x:0,y:0,z:-5},speed:1.4,appearance:{pieces:[
    piece('robe','cone',[.45,1.3,7],[0,.8,0],'#344559'),
    piece('head','sphere',[.24,10,8],[0,1.65,0],'#d7ab70'),
    piece('hood','cone',[.34,.6,7],[0,1.97,0],'#233348'),
    piece('lamp','box',[.22,.35,.22],[.55,.9,0],'#ffb962')
  ]}},
  profiles:{keeper:{radius:12,targetKinds:['traveler'],poolKey:'vital'}},
  graph:{key:'keeper',entry:'watch',states:[
    {key:'watch',intent:{type:'wait'},transitions:exits},
    {key:'approach',intent:{type:'follow',stopDistance:1.1},transitions:exits},
    {key:'strike',intent:{type:'attack',attackKey:'touch'},transitions:exits}
  ]},
  environment:{background:'#080f20',fog:.028,ground:'#111e2c',
    // A crescent of standing stones around a lamplit marker, not a campfire.
    pieces:[
      piece('floor','box',[80,.4,80],[0,-.2,0],'#111e2c'),
      ...[[-5,-6,2.4],[-3,-8,3],[0,-9,3.5],[3,-8,2.7],[5,-6,2.2]].map(([x,z,h],i)=>piece('stone-'+i,'box',[.85,h,.7],[x,h/2,z],'#29374b',[1,1,1],[0,i*.17,.08])),
      piece('marker','cylinder',[.32,.5,1.2,8],[4,.6,1],'#4a4850'),
      piece('lantern','sphere',[.2,12,8],[4,1.5,1],'#ffbe72'),
      ...[[-9,-2],[-7,7],[8,-5],[11,4],[-10,-11],[8,-12]].flatMap(([x,z],i)=>[
        piece('trunk-'+i,'cylinder',[.22,.4,5,7],[x,2.5,z],'#242c38'),
        piece('crown-'+i,'cone',[2,5,7],[x,6,z],'#142d38')])
    ],lights:[{color:'#ffb364',intensity:20,distance:13,position:[4,2,1]}]
  }
};
