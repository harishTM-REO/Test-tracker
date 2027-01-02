/**
 * Playwright Helper Functions
 * Adapted from helper.js for Playwright compatibility
 */

/**
 * Create a new page with timeout protection
 */
async function createPage(browser, maxAttempts = 2) {
  // An unresponsive Chromium never answers newPage(), and without a timeout the whole
  // job waited forever (AT 1.0 dataset stuck for hours with CPU at 0).
  const createTimeout = parseInt(process.env.PAGE_CREATE_TIMEOUT) || 20000;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let timer = null;
    let timedOut = false;
    let pagePromise = null;
    try {
      console.log(`[createPage] attempt ${attempt}/${maxAttempts} - creating page`);

      pagePromise = browser.newPage();
      const page = await Promise.race([
        pagePromise,
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            timedOut = true;
            reject(new Error(`BROWSER_UNRESPONSIVE: newPage() timed out after ${createTimeout}ms`));
          }, createTimeout);
        })
      ]);
      clearTimeout(timer);

      // Set default timeouts (compatible with both Puppeteer and Playwright)
      if (typeof page.setDefaultTimeout === 'function') {
        page.setDefaultTimeout(parseInt(process.env.PAGE_SCRAPE_TIMEOUT) || 50000);
      }
      if (typeof page.setDefaultNavigationTimeout === 'function') {
        page.setDefaultNavigationTimeout(parseInt(process.env.PAGE_NAVIGATION_TIMEOUT) || 30000);
      }

      // Set viewport (compatible with both Puppeteer and Playwright)
      const viewportConfig = { width: 1920, height: 1080 };
      if (typeof page.setViewportSize === 'function') {
        // Playwright (bounded by the page default timeout set above)
        await page.setViewportSize(viewportConfig);
      } else if (typeof page.setViewport === 'function') {
        // Puppeteer
        await page.setViewport(viewportConfig);
      }

      console.log(`[createPage] ✅ Page created successfully`);
      return page;
    } catch (error) {
      clearTimeout(timer);
      console.log(`[createPage] attempt ${attempt} failed: ${error.message}`);

      if (timedOut) {
        // If the browser answers late, close the orphaned page instead of leaking it
        pagePromise.then(late => late && late.close().catch(() => {}), () => {});
        // Retrying on the same browser would hang again - let the caller replace it
        console.error(`[createPage] ❌ Browser is unresponsive - giving up on this browser`);
        throw error;
      }

      // ✅ FIX: If browser is dead/crashed, fail immediately without retry
      const isBrowserDead = error.message?.includes('Target page, context or browser has been closed') ||
                           error.message?.includes('Browser has been closed') ||
                           error.message?.includes('Session closed');

      if (isBrowserDead) {
        console.error(`[createPage] ❌ Browser is dead/crashed - cannot recover`);
        throw new Error(`BROWSER_DEAD: ${error.message}`);
      }

      if (attempt < maxAttempts) {
        console.log(`[createPage] timeout -> retrying after 500ms`);
        await new Promise(resolve => setTimeout(resolve, 500));
      } else {
        throw new Error(`CREATEPAGE_FAILED: ${error.message}`);
      }
    }
  }
}

/**
 * Navigate to a page with retry logic
 */
async function navigateToPage(page, url, options = {}) {
  // Extract maxRetries from options, default to 2 if not provided
  const maxRetries = options.maxRetries !== undefined ? options.maxRetries : 2;
  const timeout = parseInt(process.env.PAGE_NAVIGATION_TIMEOUT) || 30000;

  const defaultOptions = {
    waitUntil: 'domcontentloaded',
    timeout: timeout,
    ...options
  };

  // Remove maxRetries from navigation options to avoid passing it to page.goto
  delete defaultOptions.maxRetries;

  for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
    try {
      console.log(`[navigateToPage] Navigating to ${url} (attempt ${attempt}/${maxRetries + 1})`);

      const response = await page.goto(url, defaultOptions);

      console.log(`[navigateToPage] ✅ Navigation successful (status: ${response?.status()})`);
      return response;
    } catch (error) {
      console.log(`[navigateToPage] Attempt ${attempt} failed: ${error.message}`);

      // ✅ OPTIMIZATION: Don't retry on permanent connection errors
      const isPermanentError = error.message.includes('ERR_CONNECTION_REFUSED') ||
                              error.message.includes('ERR_NAME_NOT_RESOLVED') ||
                              error.message.includes('ERR_ADDRESS_UNREACHABLE') ||
                              error.message.includes('ERR_CONNECTION_TIMED_OUT') ||
                              error.message.includes('net::ERR_');

      if (isPermanentError) {
        console.log(`[navigateToPage] ❌ Permanent connection error, failing immediately`);
        throw error;
      }

      if (attempt <= maxRetries) {
        const delay = attempt * 1000;
        console.log(`[navigateToPage] Retrying after ${delay}ms...`);
        await new Promise(resolve => setTimeout(resolve, delay));
      } else {
        throw error;
      }
    }
  }
}

/**
 * Detect CAPTCHA on page
 */
async function detectCaptcha(page) {
  try {
    const captchaDetected = await page.evaluate(() => {
      // Check for common CAPTCHA indicators
      const captchaSelectors = [
        'iframe[src*="recaptcha"]',
        'iframe[src*="hcaptcha"]',
        'iframe[src*="captcha"]',
        '[class*="captcha"]',
        '[id*="captcha"]',
        '.g-recaptcha',
        '#hcaptcha',
        '.h-captcha'
      ];

      for (const selector of captchaSelectors) {
        if (document.querySelector(selector)) {
          return true;
        }
      }

      // Check for CAPTCHA keywords in page text
      const bodyText = document.body?.innerText?.toLowerCase() || '';
      const captchaKeywords = ['verify you are human', 'complete the captcha', 'prove you are not a robot'];

      for (const keyword of captchaKeywords) {
        if (bodyText.includes(keyword)) {
          return true;
        }
      }

      return false;
    });

    if (captchaDetected) {
      console.log('🤖 CAPTCHA detected on page');
    }

    return captchaDetected;
  } catch (error) {
    console.warn('⚠️ Error detecting CAPTCHA:', error.message);
    return false;
  }
}

/**
 * Handle cookie consent banners
 */
async function handleCookieConsent(page) {
  try {
    const consentButtonSelectors = [
      'button:has-text("Accept")',
      'button:has-text("Accept all")',
      'button:has-text("Agree")',
      'button:has-text("OK")',
      'button:has-text("I agree")',
      'button:has-text("Allow all")',
      '[id*="accept"]',
      '[class*="accept"]',
      '.cookie-accept',
      '#cookie-accept',
      '.consent-accept'
    ];

    for (const selector of consentButtonSelectors) {
      try {
        const button = await page.$(selector);
        if (button) {
          await button.click({ timeout: 2000 });
          console.log(`✅ Clicked cookie consent button: ${selector}`);
          // Wait 500ms (compatible with both Puppeteer and Playwright)
          await new Promise(resolve => setTimeout(resolve, 500));
          return true;
        }
      } catch (error) {
        // Continue to next selector
      }
    }

    return false;
  } catch (error) {
    console.warn('⚠️ Error handling cookie consent:', error.message);
    return false;
  }
}

/**
 * Close page safely
 */
async function closePage(page) {
  if (!page) {
    console.log('[closePage] Page is null');
    return;
  }

  // Check if page is already closed (compatible with both)
  try {
    if (typeof page.isClosed === 'function' && page.isClosed()) {
      console.log('[closePage] Page already closed');
      return;
    }
  } catch (e) {
    // If isClosed check fails, try to close anyway
  }

  // ✅ ENHANCED: Multi-attempt page close with force-close for crashes
  let attempts = 0;
  const maxAttempts = 3;

  while (attempts < maxAttempts) {
    try {
      // Attempt 1: Normal close
      await Promise.race([
        page.close(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Close timeout')), 3000))
      ]);
      console.log('[closePage] ✅ Page closed successfully');
      return true;
    } catch (error) {
      attempts++;

      // If this was the last attempt, log and give up
      if (attempts >= maxAttempts) {
        console.warn(`[closePage] ⚠️ Failed to close page after ${maxAttempts} attempts: ${error.message}`);

        // ✅ LAST RESORT: Try force-closing via context
        try {
          const context = page.context();
          if (context) {
            const pages = context.pages();
            const pageIndex = pages.indexOf(page);
            if (pageIndex > -1) {
              console.log('[closePage] 🔧 Attempting force-close via context...');
              let forceTimer = null;
              await Promise.race([
                context.close(),
                new Promise((_, reject) => { forceTimer = setTimeout(() => reject(new Error('Context close timeout')), 5000); })
              ]).catch(() => {}).finally(() => clearTimeout(forceTimer));
            }
          }
        } catch (forceError) {
          console.warn(`[closePage] ⚠️ Force-close also failed: ${forceError.message}`);
        }
        // The page never closed: the browser is probably frozen. Callers use this to have
        // the pool replace it instead of reusing it.
        return false;
      }

      // Log retry attempt
      console.warn(`[closePage] ⚠️ Attempt ${attempts} failed: ${error.message}, retrying...`);
      await new Promise(resolve => setTimeout(resolve, 500));
    }
  }
}

/**
 * Close browser safely
 */
async function closeBrowser(browser) {
  if (!browser) {
    console.log('[closeBrowser] Browser is null');
    return;
  }

  try {
    await browser.close();
    console.log('[closeBrowser] ✅ Browser closed successfully');
  } catch (error) {
    console.warn(`[closeBrowser] ⚠️ Error closing browser: ${error.message}`);
  }
}

/**
 * Extract domain name from URL
 */
function extractDomainName(url) {
  try {
    const urlObj = new URL(url);
    return urlObj.hostname;
  } catch (error) {
    console.warn(`⚠️ Error extracting domain from ${url}:`, error.message);
    return url;
  }
}

/**
 * Extract domain (protocol + hostname)
 */
function extractDomain(url) {
  try {
    const urlObj = new URL(url);
    return `${urlObj.protocol}//${urlObj.hostname}`;
  } catch (error) {
    console.warn(`⚠️ Error extracting domain from ${url}:`, error.message);
    return url;
  }
}

/**
 * Normalize URL
 */
function normalizeUrl(url) {
  try {
    const urlObj = new URL(url);
    // Remove trailing slash
    let normalized = urlObj.href.replace(/\/+$/, '');
    // Convert to lowercase
    normalized = normalized.toLowerCase();
    return normalized;
  } catch (error) {
    return url;
  }
}

module.exports = {
  createPage,
  navigateToPage,
  detectCaptcha,
  handleCookieConsent,
  closePage,
  closeBrowser,
  extractDomainName,
  extractDomain,
  normalizeUrl
};
