/** Paint the same night landscape each time the monitor returns to idle. */
export function paint(canvas) {
  const w = canvas.width = 2400;
  const h = canvas.height = 1200;
  const c = canvas.getContext("2d");
  let seed = 842;

  /** Generate a repeatable sequence for the landscape details. */
  function random() {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  }

  /** Fill the canvas with evenly spaced color stops along a gradient. */
  function wash(gradient, colors) {
    colors.forEach((color, i) => gradient.addColorStop(i / (colors.length - 1), color));
    c.fillStyle = gradient;
    c.fillRect(0, 0, w, h);
  }

  /** Draw a soft radial light in the sky. */
  function glow(x, y, r, ...colors) {
    wash(c.createRadialGradient(x, y, 0, x, y, r), [...colors, "transparent"]);
  }
  wash(c.createLinearGradient(0,0,0,h), ["#0e0d24","#18133c","#302060","#7050b8","#b97bff"]);
  glow(1840, 958, 1050, "#d796f2", "#935be293");
  glow(45, 790, 870, "#6934d5ae", "#4923996a");
  glow(1130, 470, 810, "#100b28e0", "#130e3290");
  for (let i = 0; i < 1350; i++) {
    const x = random()*w, y = random()*h*.8, r = random() ** 5 * 1.85 + .55;
    c.globalAlpha = (random()*.8+.16)*(1-y/h);
    c.fillStyle = "#e7e6ff";
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI*2);
    c.fill();
    if (r > 2.25) {
      c.fillRect(x-.5,y-5,1,10);
      c.fillRect(x-5,y-.5,10,1);
    }
  }
  c.globalAlpha = 1;
  for (const [x,y,l] of [[455,347,177],[541,385,82],[1675,190,110],[2050,527,90]]) {
    const streak = c.createLinearGradient(x,y,x+l,y-l*.49);
    streak.addColorStop(0,"#d2c6ffb5");
    streak.addColorStop(1,"transparent");
    c.fillStyle = streak;
    c.beginPath();
    c.moveTo(x,y);
    c.lineTo(x+l,y-l*.49);
    c.lineTo(x,y+3);
    c.fill();
  }
  glow(1895,355,250,"#d9b1ff3d","#ac7aff14");
  c.beginPath();
  c.arc(1895,355,66,-.35,1.25*Math.PI);
  c.bezierCurveTo(1840,369,1912,408,1957,332);
  c.fillStyle = "#e8dbff";
  c.fill();

  /** Draw a pine silhouette scaled to the surrounding terrain. */
  function pine(x,y,height) {
    c.beginPath();
    c.moveTo(x,y-height);
    for (const side of [-1,1]) {
      for (let i = 1; i < 10; i++) {
        const t = side < 0 ? i/10 : 1-i/10;
        const reach = (.025+t*.16)*height*(.62+random()*.5)*side;
        c.lineTo(x+reach,y-height*(1-t)+5);
        c.lineTo(x+reach*.48,y-height*(1-t));
      }
      c.lineTo(x, side < 0 ? y+5 : y-height);
    }
    c.fill();
  }

  /** Build and shade a mountain ridge from a few control points. */
  function ridge(points, roughness, color, base, trees = 0) {
    const heights = [];

    /** Subdivide the slope with progressively smaller height variations. */
    function segment(x1,y1,x2,y2,scale) {
      if (x2-x1 < 3) { heights.push([x1,y1]); return; }
      const x = (x1+x2)/2, y = (y1+y2)/2 + (random()-.5)*scale;
      segment(x1,y1,x,y,scale*.59);
      segment(x,y,x2,y2,scale*.59);
    }
    for (let i=1;i<points.length;i++) segment(...points[i-1],...points[i],roughness);
    const gradient = c.createLinearGradient(0,Math.min(...points.map(p=>p[1])),0,h);
    gradient.addColorStop(0,color);
    gradient.addColorStop(1,base);
    c.fillStyle = gradient;
    c.beginPath();
    c.moveTo(0,h);
    for (const [x,y] of heights) c.lineTo(x,y);
    c.lineTo(w, heights.at(-1)[1]);
    c.lineTo(w,h);
    c.fill();
    if (trees) {
      for (const [x,y] of heights) {
        if (random() < .31) pine(x,y+4,trees*(.15+random()**4)*(.25+Math.abs(x-1200)/1450));
      }
    }
  }
  ridge([[0,631],[260,733],[502,586],[856,820],[1279,952],[1620,778],[1791,682],[1939,763],[2220,566],[2400,602]],95,"#503797","#9767d9");
  ridge([[0,536],[218,678],[383,630],[806,872],[1160,955],[1464,899],[1680,783],[1810,846],[2104,679],[2400,523]],90,"#34256e","#7751bf");
  ridge([[0,601],[338,750],[467,726],[756,877],[1146,1007],[1440,960],[1920,832],[2160,747],[2400,648]],56,"#251c59","#523895",22);
  ridge([[0,704],[406,810],[916,1017],[1280,1049],[1667,928],[1944,913],[2400,710]],60,"#17143f","#372578",42);
  ridge([[0,760],[419,943],[1050,1110],[1438,1068],[1744,1029],[1999,908],[2400,840]],47,"#100e2e","#1a1441",82);
  ridge([[0,866],[280,1007],[751,1120],[1482,1195],[1991,1061],[2400,890]],35,"#0c0b24","#09091d",166);
}
