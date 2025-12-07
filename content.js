// Content script to add Popular/Brokie badges to YouTube homepage videos

(function() {
  'use strict';

  // State management
  let buminessEnabled = false;
  let stateLoaded = false;
  const apiKey = 'AIzaSyBFX_zZLvlps0xMnC7Ni7SfkTSRVZ-y7FY';
  const videoKidFriendlyCache = new Map();

  // Load saved state from storage
  chrome.storage.sync.get(['buminessEnabled'], (result) => {
    buminessEnabled = result.buminessEnabled || false;
    stateLoaded = true;
    // Always process ads (cover them) regardless of toggle state
    processAds();
    if (buminessEnabled) {
      processVideos();
    } else {
      removeAllBadges();
    }
  });

  // Listen for messages from popup
  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === 'toggleBuminess') {
      buminessEnabled = request.enabled;
      // Always process ads (cover them) regardless of toggle state
      processAds();
      if (buminessEnabled) {
        processVideos();
      } else {
        removeAllBadges();
      }
      sendResponse({ success: true });
    } else if (request.action === 'getVideoTitles') {
      const videos = [];
      const seenTitles = new Set();
      
      // Find all video containers on homepage
      const videoContainers = document.querySelectorAll(
        'ytd-rich-item-renderer, ytd-video-renderer, ytd-grid-video-renderer, ytd-rich-grid-media, ytd-reel-item-renderer'
      );
      
      videoContainers.forEach(container => {
        // Try multiple selectors for video title
        const titleSelectors = [
          '#video-title',
          'a#video-title',
          '[id="video-title"]',
          'ytd-video-meta-block #video-title',
          '#video-title-link',
          'a#video-title-link'
        ];
        
        let titleElement = null;
        for (const selector of titleSelectors) {
          titleElement = container.querySelector(selector);
          if (titleElement) break;
        }
        
        if (titleElement) {
          const titleText = titleElement.textContent.trim();
          if (titleText && titleText.length > 0 && !seenTitles.has(titleText)) {
            seenTitles.add(titleText);
            videos.push({
              title: titleText,
              videoId: container.getAttribute('data-context-item-id') ||
                      container.querySelector('[data-context-item-id]')?.getAttribute('data-context-item-id') ||
                      container.querySelector('a[href*="/watch"]')?.href.match(/[?&]v=([^&]+)/)?.[1] || null
            });
          }
        }
      });
      
      // Fallback: try direct title selectors
      if (videos.length === 0) {
        const allTitleElements = document.querySelectorAll('#video-title, a#video-title, [id="video-title"]');
        allTitleElements.forEach(element => {
          const titleText = element.textContent.trim();
          if (titleText && titleText.length > 0 && !seenTitles.has(titleText)) {
            seenTitles.add(titleText);
            videos.push({ title: titleText, videoId: null });
          }
        });
      }
      
      sendResponse({ videos: videos });
    }
    return true;
  });

  // Function to remove all badges
  function removeAllBadges() {
    const badges = document.querySelectorAll('.extentio-badge, .extentio-kid-friendly-badge');
    badges.forEach(badge => badge.remove());
  }

  // Function to check if video is clickbait
  async function checkClickbait(videoId) {
    if (!videoId) return null;
    
    try {
      const url = `https://www.googleapis.com/youtube/v3/videos?part=snippet,statistics&id=${videoId}&key=${apiKey}`;
      const response = await fetch(url);
      const data = await response.json();

      if (!data.items || data.items.length === 0) {
        return null;
      }

      const video = data.items[0];
      let clickbaitScore = 0;

      // ========== TITLE ANALYSIS (0-80 points) - STRICT VERSION ==========
      const title = (video.snippet.title || '').trim();
      const titleLower = title.toLowerCase();
      
      // All caps words (more points, stricter)
      const words = title.split(/\s+/);
      const allCapsWords = words.filter(word => word.length > 1 && word === word.toUpperCase() && /[A-Z]/.test(word));
      clickbaitScore += Math.min(allCapsWords.length * 5, 25); // Increased from 3 to 5, max from 15 to 25
      
      // Emoji count (more points per emoji)
      const emojiRegex = /[\u{1F300}-\u{1F9FF}]|[\u{2600}-\u{26FF}]|[\u{2700}-\u{27BF}]/gu;
      const emojiCount = (title.match(emojiRegex) || []).length;
      clickbaitScore += Math.min(emojiCount * 8, 25); // Increased from 5 to 8, max from 15 to 25
      
      // Emotional trigger words (more points, more words)
      const emotionalWords = [
        'shocking', 'shocked', 'insane', 'unbelievable', 'exposed', 'expose', 'exposing',
        'destroyed', 'destroy', 'destroying', 'ended', 'ruined', 'cancelled', 'canceled',
        'secret', 'secrets', 'truth', 'truths', 'hidden', 'they don\'t want you to know',
        'you won\'t believe', 'this will blow your mind', 'mind-blowing', 'mind blown',
        'jaw-dropping', 'you need to see this', 'watch until the end', 'watch till the end',
        'before it\'s deleted', 'they tried to hide this', 'banned', 'illegal', 'broke the internet',
        'police', 'arrested', 'caught', 'leaked', 'leak', 'scandal', 'controversy', 'controversial',
        'gone wrong', 'went viral', 'viral', 'trending', 'everyone is talking about',
        'nobody expected this', 'you\'ll never guess', 'wait for it', 'at the end',
        'this changes everything', 'game changer', 'life changing', 'you need to know',
        'breaking', 'breaking news', 'urgent', 'important', 'must watch', 'must see',
        'insider', 'insider information', 'leaked footage', 'never before seen',
        'the reason why', 'here\'s why', 'this is why', 'the real reason',
        'exclusive', 'first time', 'never seen', 'unseen', 'rare', 'rare footage'
      ];
      for (const word of emotionalWords) {
        if (titleLower.includes(word)) {
          clickbaitScore += 5; // Increased from 3 to 5
        }
      }
      clickbaitScore = Math.min(clickbaitScore, 30); // Increased max from 20 to 30
      
      // Question marks (more points)
      if (title.includes('?') || title.includes('？')) {
        clickbaitScore += 15; // Increased from 10 to 15
      }
      
      // Number lists (more points, detect more patterns)
      if (/\d+\s*(ways?|things?|reasons?|tips?|tricks?|secrets?|facts?|methods?|hacks?|rules?)/i.test(title)) {
        clickbaitScore += 15; // Increased from 10 to 15
      }
      
      // Vague promises (more points, more phrases)
      const vaguePromises = [
        'this will change', 'everything you know', 'the truth about', 'the real truth',
        'what they don\'t want', 'you\'ve been lied to', 'the real reason', 'the actual reason',
        'why nobody talks about', 'nobody tells you', 'they don\'t want you to know',
        'the secret they', 'what really happened', 'the untold story', 'the full story',
        'you don\'t know', 'you didn\'t know', 'most people don\'t know',
        'the shocking truth', 'the hidden truth', 'the dark truth'
      ];
      for (const phrase of vaguePromises) {
        if (titleLower.includes(phrase)) {
          clickbaitScore += 15; // Increased from 10 to 15
          break;
        }
      }
      
      // Comparison phrases (more points)
      if (/\b(vs|versus|compared to|better than|worse than|vs\.|v\.|beats|destroys)\b/i.test(title)) {
        clickbaitScore += 8; // Increased from 5 to 8
      }
      
      // Time pressure (more points, more phrases)
      if (/\b(before it\'s deleted|limited time|gone forever|last chance|only today|hurry|act now|don\'t miss)\b/i.test(title)) {
        clickbaitScore += 10; // Increased from 5 to 10
      }
      
      // Reaction phrases (new detection)
      if (/\b(reacts?|reaction|reacting|my reaction|first reaction|genuine reaction)\b/i.test(title)) {
        clickbaitScore += 10;
      }
      
      // "Prank" or "Challenge" patterns (new detection)
      if (/\b(prank|challenge|dare|experiment|test|trying|tries)\b/i.test(title)) {
        clickbaitScore += 8;
      }
      
      // Clickbait phrases (new detection)
      if (/\b(you won\'t believe what|wait until|just wait|you have to see|can\'t believe|unreal)\b/i.test(title)) {
        clickbaitScore += 12;
      }

      // ========== ENGAGEMENT ANALYSIS (0-50 points) - STRICT VERSION ==========
      const viewCount = parseInt(video.statistics.viewCount || 0);
      const likeCount = parseInt(video.statistics.likeCount || 0);
      const commentCount = parseInt(video.statistics.commentCount || 0);
      
      if (viewCount > 0) {
        // Low like rate (stricter thresholds)
        const likeRate = (likeCount / viewCount) * 100;
        if (likeRate < 0.3 && viewCount > 5000) { // Stricter: 0.3% instead of 0.5%, lower view threshold
          clickbaitScore += 30; // Increased from 20 to 30
        } else if (likeRate < 0.7 && viewCount > 5000) { // Stricter: 0.7% instead of 1.0%
          clickbaitScore += 20; // Increased from 10 to 20
        } else if (likeRate < 1.5 && viewCount > 10000) {
          clickbaitScore += 10; // New threshold
        }
        
        // Low comment rate (stricter thresholds)
        const commentRate = (commentCount / viewCount) * 100;
        if (commentRate < 0.05 && viewCount > 5000) { // Stricter: 0.05% instead of 0.1%
          clickbaitScore += 25; // Increased from 15 to 25
        } else if (commentRate < 0.2 && viewCount > 5000) { // Stricter: 0.2% instead of 0.3%
          clickbaitScore += 15; // Increased from 5 to 15
        } else if (commentRate < 0.5 && viewCount > 10000) {
          clickbaitScore += 8; // New threshold
        }
        
        // High views with very low engagement (stricter)
        if (viewCount > 50000 && likeRate < 0.5) { // Lower threshold: 50k instead of 100k, 0.5% instead of 0.3%
          clickbaitScore += 15; // Increased from 5 to 15
        }
        
        // Dislike ratio (if available, high dislikes = clickbait)
        // Note: YouTube API doesn't provide dislike count anymore, but we can infer from low like rate
        if (viewCount > 10000 && likeRate < 0.3) {
          clickbaitScore += 10; // Additional penalty for very low engagement
        }
      }

      // ========== DESCRIPTION ANALYSIS (0-20 points) - STRICT VERSION ==========
      const description = (video.snippet.description || '').toLowerCase();
      
      // Very short description (stricter)
      if (description.length < 150 && viewCount > 5000) { // Stricter: 150 chars instead of 100, lower view threshold
        clickbaitScore += 10; // Increased from 5 to 10
      } else if (description.length < 200 && viewCount > 10000) {
        clickbaitScore += 5; // New threshold
      }
      
      // Excessive tags (stricter)
      const tags = video.snippet.tags || [];
      if (tags.length > 15) { // Stricter: 15 instead of 20
        clickbaitScore += 10; // Increased from 5 to 10
      } else if (tags.length > 10) {
        clickbaitScore += 5; // New threshold
      }
      
      // Repetitive keywords in description (new detection)
      const descriptionWords = description.split(/\s+/);
      const wordFrequency = {};
      descriptionWords.forEach(word => {
        if (word.length > 4) {
          wordFrequency[word] = (wordFrequency[word] || 0) + 1;
        }
      });
      const repeatedWords = Object.values(wordFrequency).filter(count => count > 3).length;
      if (repeatedWords > 2) {
        clickbaitScore += 8; // Keyword stuffing detection
      }

      // ========== FINAL DETERMINATION - STRICT THRESHOLD ==========
      // Score 0-20: Not Clickbait (stricter: was 0-30)
      // Score 21-40: Possibly Clickbait (stricter: was 31-60)
      // Score 41+: Clickbait (stricter: was 61+)
      const isClickbait = clickbaitScore >= 21; // Lowered from 31 to 21

      return isClickbait;
    } catch (error) {
      console.error('Error checking clickbait status:', error);
      return null;
    }
  }

  // Function to check if video is kid-friendly
  async function checkKidFriendly(videoId) {
    if (!videoId) return null;
    
    // Check cache first
    if (videoKidFriendlyCache.has(videoId)) {
      return videoKidFriendlyCache.get(videoId);
    }

    try {
      const url = `https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails&id=${videoId}&key=${apiKey}`;
      const response = await fetch(url);
      const data = await response.json();

      if (!data.items || data.items.length === 0) {
        return null;
      }

      const video = data.items[0];
      let isKidFriendly = true;

      // Check 1: Age restriction
      if (video.contentDetails && video.contentDetails.contentRating) {
        const rating = video.contentDetails.contentRating.ytRating;
        if (rating === 'ytAgeRestricted') {
          isKidFriendly = false;
          videoKidFriendlyCache.set(videoId, false);
          return false;
        }
      }

      // Check 2: Category (some categories are less kid-friendly)
      const nonKidFriendlyCategories = ['24', '25', '26']; // News, Politics, Nonprofits
      if (video.snippet.categoryId && nonKidFriendlyCategories.includes(video.snippet.categoryId)) {
        // These categories are generally okay, but we'll check other factors
      }

      // ========== CHECK 2: Extreme Vulgar Words Only (fuck, shit, bitch, ass are allowed) ==========
      const vulgarSwearWords = [
        // Most extreme/offensive words only (fuck, shit, bitch, ass are allowed)

        'dickhead', 'dickheads',
        'pussy', 'pussies',
        'slut', 'sluts', 'slutty',
        'whore', 'whores',
        'cunt', 'cunts',
        'motherfucker', 'motherfuckers',
        'cocksucker', 'cocksuckers',
        // Profanity indicators (only explicit ones)
        'explicit language', 'strong language'
      ];

      // ========== CHECK 3: Violence Keywords (STRICT) ==========
      const violenceKeywords = [
        'violence', 'violent', 'violently',
        'fight', 'fighting', 'fights', 'fighter', 'fighters',
        'battle', 'battles', 'battling', 'battleground',
        'war', 'wars', 'warfare', 'warrior', 'warriors',
        'kill', 'kills', 'killing', 'killed', 'killer', 'killers',
        'murder', 'murders', 'murdered', 'murdering', 'murderer', 'murderers',
        'death', 'deaths', 'dying', 'die', 'dies', 'dead', 'deadly',
        'blood', 'bloody', 'bleeding', 'bloodshed',
        'weapon', 'weapons', 'gun', 'guns', 'gunfire', 'shooting', 'shot',
        'knife', 'knives', 'stabbing', 'stabbed', 'stab',
        'bomb', 'bombs', 'bombing', 'bombed', 'explosion', 'explosions', 'explosive',
        'attack', 'attacks', 'attacking', 'attacked', 'attacker', 'attackers',
        'assault', 'assaults', 'assaulting', 'assaulted',
        'torture', 'torturing', 'tortured', 'torturer',
        'brutal', 'brutality', 'brutally',
        'aggressive', 'aggression', 'aggressively',
        'combat', 'combats', 'combating',
        'destruction', 'destroy', 'destroys', 'destroying', 'destroyed', 'destructive',
        'riot', 'riots', 'rioting', 'rioted',
        'terrorism', 'terrorist', 'terrorists', 'terror',
        'massacre', 'massacres', 'massacring', 'massacred',
        'genocide', 'genocidal',
        'execution', 'executions', 'execute', 'executes', 'executing', 'executed',
        'suicide', 'suicides', 'suicidal',
        'homicide', 'homicides', 'homicidal'
      ];

      // ========== CHECK 4: Gore Keywords (STRICT) ==========
      const goreKeywords = [
        'gore', 'gory', 'gored',
        'guts', 'gutting', 'gutted',
        'gorefest', 'gore-filled', 'gorey',
        'dismemberment', 'dismember', 'dismembered', 'dismembering',
        'decapitation', 'decapitate', 'decapitated', 'decapitating',
        'mutilation', 'mutilate', 'mutilated', 'mutilating',
        'dismembered', 'severed', 'sever', 'severing',
        'bloody', 'bloodbath', 'bloodshed', 'blood-soaked',
        'grisly', 'gruesome', 'horrific', 'horrifying',
        'carnage', 'carnage-filled',
        'brutal death', 'brutal killing',
        'extreme violence', 'graphic violence', 'excessive violence',
        'torture porn', 'gore porn',
        'snuff', 'snuff film',
        'extreme gore', 'graphic gore', 'excessive gore'
      ];

      // ========== CHECK 5: Other Adult Content Keywords ==========
      const adultKeywords = [
        'explicit', 'nsfw', 'mature', 'adult', '18+', 'adults only',
        'horror', 'scary', 'terrifying', 'nightmare', 'nightmares',
        'sexual', 'sexuality', 'sex', 'sexy', 'porn', 'pornographic', 'pornography',
        'nudity', 'nude', 'naked', 'nakedness',
        'drugs', 'drug', 'drug use', 'drug abuse', 'cocaine', 'heroin', 'marijuana', 'weed', 'cannabis',
        'alcohol', 'drunk', 'drinking', 'beer', 'wine', 'liquor', 'alcoholic',
        'smoking', 'cigarette', 'cigarettes', 'tobacco', 'vape', 'vaping',
        'crime', 'criminal', 'criminals', 'illegal', 'felony', 'misdemeanor',
        'gang', 'gangs', 'gangster', 'gangsters', 'gang violence',
        'weapons', 'weapon', 'firearm', 'firearms', 'ammunition', 'ammo',
        'disturbing', 'disturbing content', 'graphic content', 'explicit content',
        'not safe for work', 'not for kids', 'not suitable for children',
        'parental advisory', 'viewer discretion', 'content warning'
      ];

      // Combine all text from video
      const title = (video.snippet.title || '').toLowerCase();
      const description = (video.snippet.description || '').toLowerCase();
      const tags = (video.snippet.tags || []).map(t => t.toLowerCase());
      const channelTitle = (video.snippet.channelTitle || '').toLowerCase();

      const allText = `${title} ${description} ${tags.join(' ')} ${channelTitle}`;

      // ========== CHECKING: If ANY inappropriate keyword is found ==========
      
      // Check for vulgar swear words only (mild cursing like "damn", "hell", "crap" are allowed)
      for (const swear of vulgarSwearWords) {
        if (allText.includes(swear)) {
          isKidFriendly = false;
          break;
        }
      }

      // Check for violence (if not already flagged)
      if (isKidFriendly) {
        for (const violence of violenceKeywords) {
          if (allText.includes(violence)) {
            isKidFriendly = false;
            break;
          }
        }
      }

      // Check for gore (if not already flagged)
      if (isKidFriendly) {
        for (const gore of goreKeywords) {
          if (allText.includes(gore)) {
            isKidFriendly = false;
            break;
          }
        }
      }

      // Check for other adult content (if not already flagged)
      if (isKidFriendly) {
        for (const adult of adultKeywords) {
          if (allText.includes(adult)) {
            isKidFriendly = false;
            break;
          }
        }
      }

      // ========== CHECK 6: Pattern Matching for Explicit Content ==========
      const inappropriatePatterns = [
        /\b(18\+|r-rated|mature content|explicit content|adult content)\b/i,
        /\b(not for kids|not suitable for children|parental guidance|viewer discretion)\b/i,
        /\b(contains.*violence|graphic.*violence|extreme.*violence)\b/i,
        /\b(contains.*gore|graphic.*gore|extreme.*gore)\b/i,
        /\b(strong language|foul language|explicit language)\b/i,
        /\b(content warning|trigger warning|disturbing content)\b/i
      ];

      if (isKidFriendly) {
        for (const pattern of inappropriatePatterns) {
          if (pattern.test(title) || pattern.test(description)) {
            isKidFriendly = false;
            break;
          }
        }
      }

      // Check 5: Kid-friendly categories (positive indicators)
      const kidFriendlyCategories = ['1', '10', '15', '17', '19', '20', '22', '23', '24', '25', '26', '27', '28'];
      // Education (27), Entertainment (24), Music (10), etc. are generally safe

      videoKidFriendlyCache.set(videoId, isKidFriendly);
      return isKidFriendly;
    } catch (error) {
      console.error('Error checking kid-friendly status:', error);
      return null;
    }
  }

  // Function to check if an element is an ad
  function isAd(element) {
    if (!element) return false;
    
    // Check for common YouTube ad selectors
    const adSelectors = [
      'ytd-ad-slot-renderer',
      'ytd-promoted-video-renderer',
      'ytd-display-ad-renderer',
      '[class*="ad"]',
      '[id*="ad"]',
      '[data-ad]'
    ];
    
    // Check if element itself is an ad
    for (const selector of adSelectors) {
      if (element.matches && element.matches(selector)) {
        return true;
      }
      if (element.closest && element.closest(selector)) {
        return true;
      }
    }
    
    // Check parent elements
    let parent = element.parentElement;
    let depth = 0;
    while (parent && depth < 5) {
      for (const selector of adSelectors) {
        if (parent.matches && parent.matches(selector)) {
          return true;
        }
      }
      // Check class names and IDs for "ad" keyword
      const className = parent.className || '';
      const id = parent.id || '';
      if (typeof className === 'string' && (className.toLowerCase().includes('ad') || id.toLowerCase().includes('ad'))) {
        return true;
      }
      parent = parent.parentElement;
      depth++;
    }
    
    return false;
  }

  // Function to cover an ad with a black box and "no ad :)" text
  function coverAd(adElement) {
    // Find the main container of the ad (usually the video element or its parent)
    const container = adElement.closest('ytd-rich-item-renderer, ytd-video-renderer, ytd-grid-video-renderer, ytd-ad-slot-renderer, ytd-promoted-video-renderer') || adElement;
    
    // Skip if already covered (check both adElement and container)
    if (adElement.querySelector('.extentio-ad-cover') || container.querySelector('.extentio-ad-cover')) {
      return;
    }
    
    // Ensure container has relative positioning
    const computedStyle = window.getComputedStyle(container);
    if (computedStyle.position === 'static') {
      container.style.position = 'relative';
    }
    
    // Create black overlay
    const overlay = document.createElement('div');
    overlay.className = 'extentio-ad-cover';
    overlay.style.cssText = `
      position: absolute;
      top: 0;
      left: 0;
      width: 100%;
      height: 100%;
      background-color: #000000;
      z-index: 999998;
      display: flex;
      align-items: center;
      justify-content: center;
      pointer-events: none;
    `;
    
    // Create "no ad :)" text
    const text = document.createElement('div');
    text.textContent = 'no ad :)';
    text.style.cssText = `
      color: #FFFFFF;
      font-size: 32px;
      font-weight: bold;
      text-align: center;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Oxygen, Ubuntu, Cantarell, sans-serif;
    `;
    
    overlay.appendChild(text);
    container.appendChild(overlay);
  }

  // Function to process all ads on the page
  function processAds() {
    // Find all ad elements
    const adSelectors = [
      'ytd-ad-slot-renderer',
      'ytd-promoted-video-renderer',
      'ytd-display-ad-renderer'
    ];
    
    adSelectors.forEach(selector => {
      const ads = document.querySelectorAll(selector);
      ads.forEach(ad => {
        coverAd(ad);
      });
    });
    
    // Also check for ads in video containers (promoted videos)
    const videoContainers = document.querySelectorAll(
      'ytd-rich-item-renderer, ytd-video-renderer, ytd-grid-video-renderer'
    );
    
    videoContainers.forEach(container => {
      if (isAd(container)) {
        coverAd(container);
      }
    });
  }

  // Function to add badge to a video element
  async function addBadgeToVideo(videoElement) {
    // Only add badges if buminess is enabled
    if (!buminessEnabled) {
      return;
    }
    
    // Skip if this is an ad
    if (isAd(videoElement)) {
      return;
    }
    
    // Skip if badges already added
    if (videoElement.querySelector('.extentio-badge')) {
      return;
    }

    // Extract video ID
    const videoId = videoElement.getAttribute('data-context-item-id') ||
                   videoElement.querySelector('[data-context-item-id]')?.getAttribute('data-context-item-id') ||
                   videoElement.querySelector('a[href*="/watch"]')?.href.match(/[?&]v=([^&]+)/)?.[1];

    // If no video ID found, skip this video
    if (!videoId) {
      return;
    }

    // Check clickbait status
    const isClickbait = await checkClickbait(videoId);

    // Check kid-friendly status
    const isKidFriendly = await checkKidFriendly(videoId);

    // Find thumbnail container to place badge at bottom left
    const thumbnailContainer = videoElement.querySelector('ytd-thumbnail, #thumbnail, a#thumbnail, ytd-rich-item-renderer #thumbnail, ytd-video-renderer #thumbnail');
    
    if (thumbnailContainer) {
      // Get the actual thumbnail element or use the container
      const thumbnail = thumbnailContainer.querySelector('img, yt-img-shadow img, #img') || thumbnailContainer;
      const thumbnailParent = thumbnail.parentElement || thumbnailContainer;
      
      // Ensure parent has relative positioning
      if (getComputedStyle(thumbnailParent).position === 'static') {
        thumbnailParent.style.position = 'relative';
      }
      
      createBadgesOnThumbnail(thumbnailParent, isClickbait, isKidFriendly);
    } else {
      // Fallback: try to find any image/thumbnail in the video element
      const fallbackThumbnail = videoElement.querySelector('img, yt-img-shadow');
      if (fallbackThumbnail) {
        const thumbnailParent = fallbackThumbnail.closest('a, ytd-thumbnail, div') || fallbackThumbnail.parentElement;
        if (thumbnailParent) {
          if (getComputedStyle(thumbnailParent).position === 'static') {
            thumbnailParent.style.position = 'relative';
          }
          createBadgesOnThumbnail(thumbnailParent, isClickbait, isKidFriendly);
        }
      }
    }
  }

  // Function to create and insert badges on thumbnail
  function createBadgesOnThumbnail(thumbnailContainer, isClickbait, isKidFriendly) {
    // Check if badges already exist in this container
    if (thumbnailContainer.querySelector('.extentio-badge')) {
      return;
    }

    // Ensure container has relative positioning
    const computedStyle = window.getComputedStyle(thumbnailContainer);
    if (computedStyle.position === 'static') {
      thumbnailContainer.style.position = 'relative';
    }

    // Create Clickbait/Not Clickbait badge with Agent button styling - translucent with glowing text
    if (isClickbait !== null) {
      const clickbaitBadge = document.createElement('span');
      clickbaitBadge.className = 'extentio-badge';
      clickbaitBadge.textContent = isClickbait ? 'Clickbait' : 'Not Clickbait';
      const clickbaitColor = isClickbait ? '#FF9800' : '#4CAF50'; // Orange for clickbait, green for not clickbait
      clickbaitBadge.style.cssText = `
        position: absolute;
        bottom: 8px;
        left: 8px;
        height: 32px;
        padding: 0 12px;
        border-radius: 8px;
        font-size: 14px;
        font-weight: 500;
        color: ${clickbaitColor};
        background-color: rgba(3, 40, 39, 0.8);
        backdrop-filter: blur(8px);
        line-height: 32px;
        z-index: 999999;
        pointer-events: none;
        white-space: nowrap;
        transition: opacity 0.2s ease-in-out;
        text-shadow: 0 0 8px ${clickbaitColor}, 0 0 12px ${clickbaitColor}, 0 0 16px ${clickbaitColor};
      `;

      thumbnailContainer.appendChild(clickbaitBadge);
    }

    // Create Kid-Friendly badge (only if we have a determination) with Agent button styling - translucent with glowing text
    if (isKidFriendly !== null) {
      const kidFriendlyBadge = document.createElement('span');
      kidFriendlyBadge.className = 'extentio-badge extentio-kid-friendly-badge';
      kidFriendlyBadge.textContent = isKidFriendly ? 'Kid Friendly' : 'Not Kid Friendly';
      const kidFriendlyColor = isKidFriendly ? '#2196F3' : '#FF9800';
      const leftOffset = isClickbait !== null ? '110px' : '8px';
      kidFriendlyBadge.style.cssText = `
        position: absolute;
        bottom: 8px;
        left: ${leftOffset};
        height: 32px;
        padding: 0 12px;
        border-radius: 8px;
        font-size: 14px;
        font-weight: 500;
        color: ${kidFriendlyColor};
        background-color: rgba(3, 40, 39, 0.8);
        backdrop-filter: blur(8px);
        line-height: 32px;
        z-index: 999999;
        pointer-events: none;
        white-space: nowrap;
        transition: opacity 0.2s ease-in-out;
        text-shadow: 0 0 8px ${kidFriendlyColor}, 0 0 12px ${kidFriendlyColor}, 0 0 16px ${kidFriendlyColor};
      `;

      thumbnailContainer.appendChild(kidFriendlyBadge);
    }
  }

  // Function to process all videos on the page
  async function processVideos() {
    // Only process if buminess is enabled
    if (!buminessEnabled) {
      return;
    }

    // Process ads first (cover them)
    processAds();

    // Find all video elements on YouTube homepage
    const videoElements = document.querySelectorAll(
      'ytd-rich-item-renderer, ytd-video-renderer, ytd-grid-video-renderer'
    );

    // Filter out ads and process videos with staggered API calls to avoid rate limiting
    const nonAdVideos = Array.from(videoElements).filter(videoElement => !isAd(videoElement));
    
    const promises = nonAdVideos.map((videoElement, index) => {
      return new Promise(resolve => {
        setTimeout(() => {
          addBadgeToVideo(videoElement).then(resolve).catch(() => resolve());
        }, index * 50);
      });
    });

    await Promise.all(promises);
  }

  // Initial processing - wait for state to load
  function initializeProcessing() {
    if (stateLoaded) {
      // Always process ads (regardless of toggle state)
      processAds();
      if (buminessEnabled) {
        processVideos();
      }
    } else {
      // Wait a bit for state to load
      setTimeout(initializeProcessing, 100);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initializeProcessing);
  } else {
    initializeProcessing();
  }

  // Use MutationObserver to handle dynamically loaded content (infinite scroll)
  const observer = new MutationObserver((mutations) => {
    let shouldProcess = false;
    let shouldProcessAds = false;
    
    mutations.forEach((mutation) => {
      if (mutation.addedNodes.length > 0) {
        mutation.addedNodes.forEach((node) => {
          if (node.nodeType === 1) { // Element node
            // Check for ads
            if (node.matches && (
              node.matches('ytd-ad-slot-renderer, ytd-promoted-video-renderer, ytd-display-ad-renderer') ||
              node.querySelector('ytd-ad-slot-renderer, ytd-promoted-video-renderer, ytd-display-ad-renderer')
            )) {
              shouldProcessAds = true;
            }
            // Check for videos
            if (node.matches && (
              node.matches('ytd-rich-item-renderer, ytd-video-renderer, ytd-grid-video-renderer') ||
              node.querySelector('ytd-rich-item-renderer, ytd-video-renderer, ytd-grid-video-renderer')
            )) {
              shouldProcess = true;
            }
          }
        });
      }
    });

    if (shouldProcessAds) {
      // Process ads immediately when detected
      processAds();
    }

    if (shouldProcess && buminessEnabled) {
      // Debounce to avoid excessive processing
      clearTimeout(window.extentioProcessTimeout);
      window.extentioProcessTimeout = setTimeout(processVideos, 500);
    }
  });

  // Start observing
  observer.observe(document.body, {
    childList: true,
    subtree: true
  });

  // Also process when page becomes visible (user switches tabs back)
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && buminessEnabled) {
      setTimeout(processVideos, 1000);
    }
  });

  // Keyboard tracking for YouTube watch pages
  let deletePressed = false;
  let returnPressed = false;
  let pressedKeys = new Set();

  // Check if we're on a YouTube watch page
  function isWatchPage() {
    return window.location.href.includes('youtube.com/watch');
  }

  // Get current video URL
  function getCurrentVideoUrl() {
    if (isWatchPage()) {
      return window.location.href;
    }
    return null;
  }

  // Handle keyboard events
  function handleKeyDown(event) {
    // Only track on watch pages
    if (!isWatchPage()) {
      return;
    }

    // Track DELETE key (both Delete and Backspace)
    if (event.key === 'Delete' || event.key === 'Backspace') {
      deletePressed = true;
      pressedKeys.add('Delete');
    }

    // Track RETURN/ENTER key
    if (event.key === 'Enter' || event.keyCode === 13) {
      returnPressed = true;
      pressedKeys.add('Enter');
      
      // Check if DELETE is also currently pressed
      if (deletePressed || pressedKeys.has('Delete')) {
        event.preventDefault();
        event.stopPropagation();
        
        // Get current video URL
        const videoUrl = getCurrentVideoUrl();
        if (videoUrl) {
          // Redirect to dashboard with video URL as parameter
          const dashboardUrl = `https://east-bay-hacks-ed1t.vercel.app/dashboard?url=${encodeURIComponent(videoUrl)}`;
          window.location.href = dashboardUrl;
        }
        
        // Reset flags
        deletePressed = false;
        returnPressed = false;
        pressedKeys.clear();
      }
    }
  }

  function handleKeyUp(event) {
    if (!isWatchPage()) {
      return;
    }

    // Reset DELETE flag when key is released
    if (event.key === 'Delete' || event.key === 'Backspace') {
      deletePressed = false;
      pressedKeys.delete('Delete');
    }

    // Reset RETURN flag when key is released
    if (event.key === 'Enter' || event.keyCode === 13) {
      returnPressed = false;
      pressedKeys.delete('Enter');
    }
  }

  // Initialize keyboard tracking
  function initializeKeyboardTracking() {
    // Remove old listeners if they exist
    document.removeEventListener('keydown', handleKeyDown, true);
    document.removeEventListener('keyup', handleKeyUp, true);
    
    // Add listeners if on watch page
    if (isWatchPage()) {
      document.addEventListener('keydown', handleKeyDown, true);
      document.addEventListener('keyup', handleKeyUp, true);
    }
  }

  // Initialize on page load
  initializeKeyboardTracking();

  // Also listen for navigation changes (YouTube uses SPA navigation)
  let lastUrl = location.href;
  new MutationObserver(() => {
    const url = location.href;
    if (url !== lastUrl) {
      lastUrl = url;
      initializeKeyboardTracking();
    }
  }).observe(document, { subtree: true, childList: true });

  // Also listen to popstate for browser navigation
  window.addEventListener('popstate', () => {
    setTimeout(initializeKeyboardTracking, 100);
  });

})();

