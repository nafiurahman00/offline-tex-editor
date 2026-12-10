// Locally bundled palettes inspired by familiar editor themes; no extensions or network needed.
// Colors: chrome, editor/paper, foreground, muted, accent, info, keyword, string.
export const themes = [
  { id: 'warm-linen', name: 'Warm Linen', mode: 'light', colors: ['#ece8df', '#f7f4ed', '#393b35', '#6e7066', '#52694b', '#426c86', '#805780', '#7a652e'] },
  { id: 'sandstone', name: 'Sandstone', mode: 'light', colors: ['#e6dac6', '#f2e8d5', '#443b30', '#796b57', '#85632e', '#456c80', '#89546b', '#586c39'] },
  { id: 'parchment', name: 'Parchment', mode: 'light', colors: ['#e9ddc5', '#fbf1d9', '#4c4030', '#807057', '#80602b', '#3e6e7e', '#83547b', '#5c713d'] },
  { id: 'latte', name: 'Latte', mode: 'light', colors: ['#e9dfd3', '#f5ede3', '#483d38', '#7b6b60', '#8a5a44', '#456a87', '#805779', '#587043'] },
  { id: 'solarized-light', name: 'Solarized Light', mode: 'light', colors: ['#eee8d5', '#fdf6e3', '#586e75', '#657b83', '#467b00', '#2675a5', '#9860a3', '#526e21'] },
  { id: 'rose-pine-dawn', name: 'Rosé Pine Dawn', mode: 'light', colors: ['#f2e9e1', '#faf4ed', '#575279', '#797593', '#946237', '#286983', '#90738c', '#9b4f65'] },
  { id: 'everforest-light', name: 'Everforest Light', mode: 'light', colors: ['#e5dfc5', '#fdf6e3', '#4e5a52', '#737b66', '#607b32', '#36777a', '#8b6384', '#78672c'] },
  { id: 'ivory', name: 'Ivory', mode: 'light', colors: ['#eceae2', '#fffdf4', '#353a36', '#71756b', '#426c57', '#386b85', '#7d5680', '#74642c'] },

  { id: 'dark', name: 'Classic Dark', colors: ['#14171c', '#1b1f26', '#e6e8ec', '#98a2b3', '#5fb88a', '#84adea', '#c792ea', '#ecc48d'] },
  { id: 'vscode-dark', name: 'VS Code Dark+', colors: ['#181818', '#1e1e1e', '#d4d4d4', '#9d9d9d', '#569cd6', '#4fc1ff', '#c586c0', '#ce9178'] },
  { id: 'vscode-modern', name: 'VS Code Dark Modern', colors: ['#181818', '#1f1f1f', '#cccccc', '#9d9d9d', '#4daafc', '#9cdcfe', '#c586c0', '#ce9178'] },
  { id: 'one-dark', name: 'One Dark', colors: ['#21252b', '#282c34', '#abb2bf', '#9299a5', '#61afef', '#56b6c2', '#c678dd', '#98c379'] },
  { id: 'dracula', name: 'Dracula', colors: ['#21222c', '#282a36', '#f8f8f2', '#a5abd0', '#bd93f9', '#8be9fd', '#ff79c6', '#f1fa8c'] },
  { id: 'nord', name: 'Nord', colors: ['#2e3440', '#3b4252', '#eceff4', '#a5b1c2', '#88c0d0', '#81a1c1', '#b48ead', '#a3be8c'] },
  { id: 'tokyo-night', name: 'Tokyo Night', colors: ['#16161e', '#1a1b26', '#c0caf5', '#929ac9', '#7aa2f7', '#7dcfff', '#bb9af7', '#9ece6a'] },
  { id: 'tokyo-storm', name: 'Tokyo Night Storm', colors: ['#1f2335', '#24283b', '#c0caf5', '#969ec9', '#7aa2f7', '#7dcfff', '#bb9af7', '#9ece6a'] },
  { id: 'tokyo-moon', name: 'Tokyo Night Moon', colors: ['#1e2030', '#222436', '#c8d3f5', '#a0a8cc', '#82aaff', '#86e1fc', '#c099ff', '#c3e88d'] },
  { id: 'catppuccin-mocha', name: 'Catppuccin Mocha', colors: ['#181825', '#1e1e2e', '#cdd6f4', '#a6adc8', '#cba6f7', '#89b4fa', '#f5c2e7', '#a6e3a1'] },
  { id: 'catppuccin-macchiato', name: 'Catppuccin Macchiato', colors: ['#1e2030', '#24273a', '#cad3f5', '#a5adcb', '#c6a0f6', '#8aadf4', '#f5bde6', '#a6da95'] },
  { id: 'catppuccin-frappe', name: 'Catppuccin Frappé', colors: ['#292c3c', '#303446', '#c6d0f5', '#a5adce', '#ca9ee6', '#8caaee', '#f4b8e4', '#a6d189'] },
  { id: 'github-dark', name: 'GitHub Dark', colors: ['#010409', '#0d1117', '#e6edf3', '#9198a1', '#58a6ff', '#79c0ff', '#ff7b72', '#a5d6ff'] },
  { id: 'github-dimmed', name: 'GitHub Dark Dimmed', colors: ['#1c2128', '#22272e', '#adbac7', '#909dab', '#539bf5', '#6cb6ff', '#f47067', '#96d0ff'] },
  { id: 'gruvbox', name: 'Gruvbox Dark', colors: ['#1d2021', '#282828', '#ebdbb2', '#bdae93', '#fabd2f', '#83a598', '#d3869b', '#b8bb26'] },
  { id: 'gruvbox-soft', name: 'Gruvbox Dark Soft', colors: ['#282828', '#32302f', '#ebdbb2', '#bdae93', '#fabd2f', '#83a598', '#d3869b', '#b8bb26'] },
  { id: 'gruvbox-hard', name: 'Gruvbox Dark Hard', colors: ['#141617', '#1d2021', '#ebdbb2', '#bdae93', '#fabd2f', '#83a598', '#d3869b', '#b8bb26'] },
  { id: 'solarized-dark', name: 'Solarized Dark', colors: ['#00212b', '#002b36', '#b4c6c7', '#93a1a1', '#2aa198', '#70a9d0', '#d799bc', '#b5bd68'] },
  { id: 'monokai', name: 'Monokai', colors: ['#1e1f1c', '#272822', '#f8f8f2', '#a6a69b', '#a6e22e', '#66d9ef', '#f92672', '#e6db74'] },
  { id: 'monokai-pro', name: 'Monokai Pro', colors: ['#221f22', '#2d2a2e', '#fcfcfa', '#b0a9b3', '#ffd866', '#78dce8', '#ff6188', '#a9dc76'] },
  { id: 'night-owl', name: 'Night Owl', colors: ['#01111d', '#011627', '#d6deeb', '#8c9daf', '#82aaff', '#7fdbca', '#c792ea', '#ecc48b'] },
  { id: 'ayu-dark', name: 'Ayu Dark', colors: ['#090e14', '#0b0e14', '#bfbdb6', '#969da8', '#e6b450', '#59c2ff', '#d2a6ff', '#aad94c'] },
  { id: 'ayu-mirage', name: 'Ayu Mirage', colors: ['#191e2a', '#1f2430', '#cccac2', '#9ba5b7', '#ffcc66', '#73d0ff', '#d4bfff', '#d5ff80'] },
  { id: 'rose-pine', name: 'Rosé Pine', colors: ['#191724', '#1f1d2e', '#e0def4', '#a5a1ba', '#c4a7e7', '#9ccfd8', '#ebbcba', '#f6c177'] },
  { id: 'rose-pine-moon', name: 'Rosé Pine Moon', colors: ['#232136', '#2a273f', '#e0def4', '#a5a1ba', '#c4a7e7', '#9ccfd8', '#ea9a97', '#f6c177'] },
  { id: 'everforest', name: 'Everforest Dark', colors: ['#272e33', '#2d353b', '#d3c6aa', '#a7b0a0', '#a7c080', '#7fbbb3', '#d699b6', '#dbbc7f'] },
  { id: 'kanagawa', name: 'Kanagawa Wave', colors: ['#16161d', '#1f1f28', '#dcd7ba', '#a6a69c', '#7e9cd8', '#7fb4ca', '#957fb8', '#98bb6c'] },
  { id: 'kanagawa-dragon', name: 'Kanagawa Dragon', colors: ['#12120f', '#181616', '#c5c9c5', '#a6a69c', '#8ba4b0', '#8ea4a2', '#a292a3', '#87a987'] },
  { id: 'material-ocean', name: 'Material Ocean', colors: ['#090b10', '#0f111a', '#c7d0e9', '#929ab1', '#82aaff', '#89ddff', '#c792ea', '#c3e88d'] },
  { id: 'material-palenight', name: 'Material Palenight', colors: ['#242738', '#292d3e', '#c7d0e9', '#a0a8c0', '#82aaff', '#89ddff', '#c792ea', '#c3e88d'] },
  { id: 'material-darker', name: 'Material Darker', colors: ['#1a1a1a', '#212121', '#eeffff', '#a0a0a0', '#80cbc4', '#89ddff', '#c792ea', '#c3e88d'] },
  { id: 'synthwave', name: 'SynthWave', colors: ['#211b2d', '#262335', '#f0e4fc', '#b6a2c8', '#ff7edb', '#36f9f6', '#f97e72', '#fede5d'] },
  { id: 'shades-purple', name: 'Shades of Purple', colors: ['#241b4b', '#2d2b55', '#ffffff', '#b4a5d4', '#fad000', '#9effff', '#ff9d00', '#a5ff90'] },
  { id: 'panda', name: 'Panda', colors: ['#242526', '#292a2b', '#e6e6e6', '#a0a0a0', '#ff75b5', '#45a9f9', '#b084eb', '#19f9d8'] },
  { id: 'cobalt', name: 'Cobalt2', colors: ['#122738', '#193549', '#ffffff', '#a2b6c8', '#ffc600', '#9effff', '#ff9d00', '#a5ff90'] },
  { id: 'tomorrow-night', name: 'Tomorrow Night', colors: ['#1d1f21', '#282a2e', '#c5c8c6', '#a4a7a5', '#81a2be', '#8abeb7', '#b294bb', '#b5bd68'] },
  { id: 'high-contrast', name: 'Midnight High Contrast', colors: ['#000000', '#080808', '#ffffff', '#bfbfbf', '#ffff00', '#75dfff', '#ff9dff', '#b5ff82'] },
];

let appliedVariables = [];

export function applyTheme(id) {
  const root = document.documentElement;
  const theme = themes.find(t => t.id === id);
  for (const key of appliedVariables) root.style.removeProperty(`--${key}`);
  root.style.removeProperty("color-scheme");
  appliedVariables = [];
  if (!theme) {
    if (id === "light") root.dataset.theme = "light";
    else delete root.dataset.theme;
    return;
  }
  root.dataset.theme = theme.id;
  const light = theme.mode === "light";
  root.style.colorScheme = light ? "light" : "dark";
  const [bg, panel, ink, muted, accent, info, keyword, string] = theme.colors;
  const vars = { bg, panel, ink, muted, accent, info, "accent-ink": bg,
    line: `color-mix(in srgb, ${ink} 18%, ${panel})`, sel: `color-mix(in srgb, ${accent} 22%, ${panel})`,
    pdfbg: bg, err: light ? "#b42318" : "#ff8c8c", warn: light ? "#915c08" : "#f2c879",
    ok: string, ins: light ? "#28743d" : "#8bd49c", rem: light ? "#b42318" : "#ff8c8c",
    ours: light ? "#28743d1f" : "#8bd49c1f", theirs: light ? "#386b8524" : "#84adea24",
    keyword, string, bracket: keyword, comment: muted, number: accent,
    rail: bg, "accent-soft": panel, "button-bg": accent, "button-ink": bg, "hero-glow": panel,
    error: light ? "#b42318" : "#ff8c8c", ai: keyword, "ai-bg": bg,
    shadow: light ? "0 4px 16px #0002" : "0 4px 16px #0008" };
  appliedVariables = Object.keys(vars);
  for (const [key, value] of Object.entries(vars)) root.style.setProperty(`--${key}`, value);
}
