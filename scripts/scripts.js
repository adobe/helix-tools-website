import {
  buildBlock,
  loadHeader,
  loadFooter,
  decorateIcons,
  decorateSections,
  decorateBlocks,
  decorateTemplateAndTheme,
  waitForFirstImage,
  loadSection,
  loadSections,
  loadCSS,
  getMetadata,
  loadBlock,
  decorateBlock,
} from './aem.js';

/**
 * Helper function to create DOM elements
 * @param {string} tag DOM element to be created
 * @param {array} attributes attributes to be added
 */
export function createTag(tag, attributes, html) {
  const el = document.createElement(tag);
  if (html) {
    if (html instanceof HTMLElement || html instanceof SVGElement) {
      el.append(html);
    } else {
      el.insertAdjacentHTML('beforeend', html);
    }
  }
  if (attributes) {
    Object.entries(attributes).forEach(([key, val]) => {
      el.setAttribute(key, val);
    });
  }
  return el;
}

/*
 * Theme management functions
 */
const THEME_STORAGE_KEY = 'aem-theme-preference';
const THEME_VALUES = ['system', 'light', 'dark'];

/**
 * Gets the stored theme preference from localStorage.
 * @returns {string} The stored theme ('system', 'light', or 'dark')
 */
export function getStoredTheme() {
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY);
    if (stored && THEME_VALUES.includes(stored)) {
      return stored;
    }
  } catch (e) {
    // localStorage not available
  }
  return 'system';
}

/**
 * Stores the theme preference in localStorage.
 * @param {string} theme - The theme to store ('system', 'light', or 'dark')
 */
export function storeTheme(theme) {
  try {
    if (theme === 'system') {
      localStorage.removeItem(THEME_STORAGE_KEY);
    } else {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    }
  } catch (e) {
    // localStorage not available
  }
}

/**
 * Resolves 'system' theme to actual 'light' or 'dark' based on user preference.
 * @param {string} theme - The theme to resolve
 * @returns {string} The resolved theme ('light' or 'dark')
 */
export function resolveTheme(theme) {
  if (theme === 'system') {
    const prefersDark = window.matchMedia
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : false;
    return prefersDark ? 'dark' : 'light';
  }
  return theme;
}

/**
 * Applies the theme by setting the data-theme attribute on the document.
 * @param {string} theme - The theme to apply ('system', 'light', or 'dark')
 */
export function applyTheme(theme) {
  const resolved = resolveTheme(theme);
  document.documentElement.setAttribute('data-theme', resolved);
}

/**
 * load fonts.css and set a session storage flag
 */
async function loadFonts() {
  await loadCSS(`${window.hlx.codeBasePath}/styles/fonts.css`);
  try {
    if (!window.location.hostname.includes('localhost')) sessionStorage.setItem('fonts-loaded', 'true');
  } catch (e) {
    // do nothing
  }
}

/**
 * Builds a modal dialog with a close button and body container.
 * @returns {Array} Array containing [dialog, body] elements
 */
export function buildModal() {
  const dialog = document.createElement('dialog');
  // register events
  const handleEscape = (e) => {
    if (e.key === 'Escape') {
      // eslint-disable-next-line no-use-before-define
      closeModal();
    }
  };
  const closeModal = () => {
    dialog.close();
    document.body.removeAttribute('data-modal');
    document.removeEventListener('keydown', handleEscape);
  };
  dialog.addEventListener('focus', () => {
    document.body.dataset.modal = dialog.open;
    document.addEventListener('keydown', handleEscape);
  }, true);
  dialog.addEventListener('click', (e) => {
    // check if click target is on dialog (including backdrop)
    if (e.target === dialog) closeModal();
  });
  const close = document.createElement('button');
  close.className = 'button close-modal';
  close.setAttribute('type', 'button');
  close.innerHTML = '<i class="symbol symbol-close"></i>';
  close.addEventListener('click', closeModal);
  const body = document.createElement('div');
  dialog.append(close, body);
  return [dialog, body];
}

/**
 * Replaces image icons with inline SVGs when they enter the viewport.
 */
export function swapIcons() {
  document.querySelectorAll('span.icon > img').forEach((icon) => {
    const observer = new IntersectionObserver((entries) => {
      entries.forEach(async (entry) => {
        if (entry.isIntersecting) {
          const resp = await fetch(icon.src);
          const temp = document.createElement('div');
          temp.innerHTML = await resp.text();
          const svg = temp.querySelector('svg');
          temp.remove();
          // check if svg has inline styles
          let style = svg.querySelector('style');
          if (style) style = style.textContent.toLowerCase().includes('currentcolor');
          let fill = svg.querySelector('[fill]');
          if (fill) fill = fill.getAttribute('fill').toLowerCase().includes('currentcolor');
          // replace image with SVG, ensuring color inheritance
          if ((style || fill) || (!style && !fill)) {
            const p = icon.closest('p');
            if (p) p.removeAttribute('class');
            icon.replaceWith(svg);
          }
          observer.disconnect();
        }
      });
    }, { threshold: 0 });
    observer.observe(icon);
  });
}

/**
 * Decorates links with appropriate classes to style them as buttons
 * @param {HTMLElement} main The main container element
 */
function decorateButtons(main) {
  main.querySelectorAll('p a[href]').forEach((a) => {
    a.title = a.title || a.textContent;
    const p = a.closest('p');
    // identify standalone links
    if (a.href !== a.textContent && p.textContent === a.textContent) {
      a.className = 'button';
      const strong = a.closest('strong');
      const em = a.closest('em');
      const double = !!strong && !!em;
      if (double) a.classList.add('accent');
      else if (strong) a.classList.add('emphasis');
      else if (em) a.classList.add('outline');
      p.innerHTML = a.outerHTML;
      p.className = 'button-wrapper';
    }
  });
}

function decorateImages(main) {
  main.querySelectorAll('p img').forEach((img) => {
    const p = img.closest('p');
    p.className = 'img-wrapper';
  });
}

/**
 * Loads theme-specific styles based on the theme meta tag.
 */
async function loadThemeStyles() {
  const theme = getMetadata('theme');
  if (theme === 'powerscore') {
    await loadCSS(`${window.hlx.codeBasePath}/styles/powerscore-styles.css`);
  }
}

function updateGuideTemplateStyleBasedOnHero() {
  const isHeroContentExist = document.querySelector(
    '.guides-template .section.heading',
  );

  if (isHeroContentExist) {
    document.querySelector('main').classList.add('has-full-width-hero');
    const cardListBlocks = document.querySelectorAll('.block.card-list');
    // make card list in main category page has '.image-card-listing' class
    cardListBlocks.forEach((block) => block.classList.add('image-card-listing'));
  } else {
    document.querySelector('main').classList.add('without-full-width-hero');
  }
}

export function setUpSideNav(main, aside) {
  const sideNav = buildBlock('side-navigation', '');
  aside.append(sideNav);
  main.insertBefore(aside, main.querySelector('.section.content'));
  updateGuideTemplateStyleBasedOnHero();
  decorateBlock(sideNav);
  return loadBlock(sideNav);
}

function decorateLinks(main) {
  main.querySelectorAll('a').forEach((a) => {
    if (!a.href) return; // Skip anchors without href
    try {
      const url = new URL(a.href);
      if (url.hostname === 'tools.aem.live') {
        a.href = url.pathname;
      }
    } catch (e) {
      // Skip invalid URLs
    }
  });
}

/**
 * Decorates the main element.
 * @param {Element} main The main element
 */
// eslint-disable-next-line import/prefer-default-export
export function decorateMain(main) {
  decorateIcons(main);
  decorateImages(main);
  decorateLinks(main);
  decorateSections(main);
  decorateBlocks(main);
  decorateButtons(main);
}

let toolReadinessPromise = Promise.resolve();

/**
 * Registers one or more promises that must resolve before the page is considered ready.
 * Tools should call this to signal their initialization requirements.
 * @param {...Promise} promises - Promises to await for tool readiness
 */
export function registerToolReady(...promises) {
  toolReadinessPromise = Promise.all([toolReadinessPromise, ...promises]);
}

async function toolReady() {
  return toolReadinessPromise;
}

/**
 * Loads the site-wide banner from /banner.plain.html into the header if it has content,
 * and adds the banner height to --header-height.
 * @param {Document} doc The document
 */
async function loadBanner(doc) {
  const header = doc.querySelector('header');
  if (!header || getMetadata('supressframe')) return;
  try {
    const resp = await fetch('/banner.plain.html');
    if (resp.status !== 200) return;
    const content = document.createElement('main');
    content.innerHTML = await resp.text();
    if (!content.textContent.trim()) return;
    const wrapper = document.createElement('div');
    const banner = buildBlock('banner', '');
    banner.replaceChildren(...content.childNodes);
    wrapper.append(banner);
    header.prepend(wrapper);
    decorateBlock(banner);
    await loadBlock(banner);
    // the banner block removes itself if the user dismissed it
    if (!wrapper.isConnected) return;
    const root = document.documentElement;
    const updateHeaderHeight = (entries, observer) => {
      root.style.removeProperty('--header-height');
      if (!wrapper.isConnected) {
        observer?.disconnect();
        return;
      }
      const base = parseFloat(getComputedStyle(root).getPropertyValue('--header-height'));
      root.style.setProperty('--header-height', `${base + wrapper.offsetHeight}px`);
    };
    // the page is still hidden here: measure in the frame that shows it, before paint
    requestAnimationFrame(() => updateHeaderHeight());
    new ResizeObserver(updateHeaderHeight).observe(wrapper, { box: 'border-box' });
  } catch {
    // banner is optional
  }
}

/**
 * Loads everything needed to get to LCP.
 * @param {Element} doc The container element
 */
async function loadEager(doc) {
  document.documentElement.lang = 'en';
  applyTheme(getStoredTheme());
  decorateTemplateAndTheme();
  loadThemeStyles();
  const main = doc.querySelector('main');
  if (main) {
    decorateMain(main);
    // insert the banner before the first paint to avoid a layout shift
    await loadBanner(doc);
    document.body.classList.add('appear');
    await loadSection(main.querySelector('.section'), waitForFirstImage);
    await toolReady();
  }

  try {
    /* if desktop (proxy for fast connection) or fonts already loaded, load fonts.css */
    if (window.innerWidth >= 900 || sessionStorage.getItem('fonts-loaded')) {
      loadFonts();
    }
  } catch (e) {
    // do nothing
  }
}

/**
 * Loads everything that doesn't need to be delayed.
 * @param {Element} doc The container element
 */
async function loadLazy(doc) {
  const main = doc.querySelector('main');
  await loadSections(main);

  const { hash } = window.location;
  const element = hash ? doc.getElementById(hash.substring(1)) : false;
  if (hash && element) element.scrollIntoView();

  loadHeader(doc.querySelector('header'));
  loadFooter(doc.querySelector('footer'));

  loadCSS(`${window.hlx.codeBasePath}/styles/lazy-styles.css`);
  loadFonts();
  swapIcons(main);

  if (getMetadata('supressframe')) {
    doc.querySelector('header').remove();
    doc.querySelector('footer').remove();
  } else {
    // breadcrumb setup
    // loadBreadcrumb(main);
    // sidebar + related style setup
    const aside = main.querySelector('main > aside');
    if (aside) setUpSideNav(main, aside);
  }
}

/**
 * Loads everything that happens a lot later,
 * without impacting the user experience.
 */
function loadDelayed() {
  // eslint-disable-next-line import/no-cycle
  window.setTimeout(() => import('./delayed.js'), 3000);
  // load anything that can be postponed to the latest here

  const initContentScore = async () => {
    const CONTENT_SCORE = `${window.hlx.codeBasePath}/tools/content-score/src/scripts.js`;
    const { init } = await import(CONTENT_SCORE);
    await init();
  };

  const sk = document.querySelector('aem-sidekick');

  if (sk) initContentScore();
  else {
    document.addEventListener('sidekick-ready', initContentScore, { once: true });
  }
}

async function loadPage() {
  await loadEager(document);
  await loadLazy(document);
  loadDelayed();
}

loadPage();
