document.addEventListener('DOMContentLoaded', () => {
  const getVideoTitleButton = document.getElementById('getVideoTitle');
  const textResults = document.getElementById('textResults');
  const buminessToggle = document.getElementById('buminessToggle');
  const statusText = document.getElementById('statusText');

  // Initialize with provided API key (hidden from user)
  const apiKey = 'AIzaSyBFX_zZLvlps0xMnC7Ni7SfkTSRVZ-y7FY';
  const youtubeAPI = new YouTubeAPI(apiKey);

  // Load saved toggle state
  chrome.storage.sync.get(['buminessEnabled'], (result) => {
    const isEnabled = result.buminessEnabled || false;
    buminessToggle.checked = isEnabled;
    updateStatusText(isEnabled);
    notifyContentScript(isEnabled);
  });

  // Handle toggle change
  buminessToggle.addEventListener('change', (e) => {
    const isEnabled = e.target.checked;
    chrome.storage.sync.set({ buminessEnabled: isEnabled }, () => {
      updateStatusText(isEnabled);
      notifyContentScript(isEnabled);
    });
  });

  function updateStatusText(isEnabled) {
    statusText.textContent = isEnabled 
      ? 'Badges are enabled - showing on YouTube homepage' 
      : 'Badges are disabled';
  }

  function notifyContentScript(isEnabled) {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs[0] && tabs[0].url && tabs[0].url.includes("youtube.com")) {
        chrome.tabs.sendMessage(tabs[0].id, {
          action: 'toggleBuminess',
          enabled: isEnabled
        }, (response) => {
          if (chrome.runtime.lastError) {
            // Content script might not be loaded yet, that's okay
            console.log('Content script not ready:', chrome.runtime.lastError.message);
          }
        });
      }
    });
  }

  function displayVideos(videos) {
    if (videos && videos.length > 0) {
      let titles = [];
      
      if (typeof videos[0] === 'object' && videos[0].title) {
        // Extract just the titles from video objects
        titles = videos.map(video => video.title.trim()).filter(title => title.length > 0);
      } else {
        // Already an array of strings
        titles = videos.map(title => title.trim()).filter(title => title.length > 0);
      }
      
      if (titles.length > 0) {
        // Join with triple newlines (two blank lines between each title)
        const formattedTitles = titles.join('\n\n\n');
        textResults.textContent = formattedTitles;
        textResults.style.whiteSpace = 'pre-line';
        textResults.style.fontSize = '13px';
        textResults.style.lineHeight = '1.6';
        textResults.style.padding = '10px';
      } else {
        textResults.textContent = 'No video titles found on this page.';
      }
    } else {
      textResults.textContent = 'No video titles found on this page.';
    }
  }

  async function enhanceVideosWithAPI(videos) {
    if (!youtubeAPI || !videos || videos.length === 0) {
      return videos;
    }

    const videosWithIds = videos.filter(v => v.videoId);
    if (videosWithIds.length === 0) {
      return videos;
    }

    try {
      const videoIds = videosWithIds.map(v => v.videoId);
      const batches = [];
      for (let i = 0; i < videoIds.length; i += 50) {
        batches.push(videoIds.slice(i, i + 50));
      }

      const videoMap = new Map();
      for (const batch of batches) {
        const response = await youtubeAPI.getVideos(batch, 'snippet,statistics');
        if (response.items) {
          response.items.forEach(video => {
            videoMap.set(video.id, {
              channelName: video.snippet.channelTitle,
              channelId: video.snippet.channelId,
              views: video.statistics.viewCount,
              likes: video.statistics.likeCount
            });
          });
        }
        if (batches.length > 1) {
          await new Promise(resolve => setTimeout(resolve, 100));
        }
      }

      return videos.map(video => {
        if (video.videoId && videoMap.has(video.videoId)) {
          const apiData = videoMap.get(video.videoId);
          return {
            ...video,
            channelName: apiData.channelName || video.channelName,
            views: apiData.views,
            likes: apiData.likes
          };
        }
        return video;
      });
    } catch (error) {
      console.error('API error:', error);
      return videos;
    }
  }

  getVideoTitleButton.addEventListener('click', () => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const url = tabs[0].url;
      
      if (url.includes("youtube.com/watch")) {
        // Single video watch page
        chrome.scripting.executeScript(
          {
            target: { tabId: tabs[0].id },
            function: () => {
              const titleElement = document.querySelector('h1.title.ytd-video-primary-info-renderer');
              return titleElement ? titleElement.textContent.trim() : null;
            },
          },
          (injectionResults) => {
            if (chrome.runtime.lastError) {
              textResults.textContent = `Error: ${chrome.runtime.lastError.message}`;
              return;
            }
            const videoTitle = injectionResults[0].result;
            if (videoTitle) {
              textResults.textContent = videoTitle;
            } else {
              textResults.textContent = 'Could not find the video title on this page.';
            }
          }
        );
      } else if (url.includes("youtube.com")) {
        textResults.textContent = 'Loading videos from YouTube API...';
        
        // Step 1: Extract video IDs from homepage
        chrome.tabs.sendMessage(tabs[0].id, { action: 'getVideoTitles' }, async (response) => {
          let videoIds = [];
          
          if (chrome.runtime.lastError) {
            // Fallback: direct script injection to get video IDs
            const injectionResult = await new Promise((resolve) => {
              chrome.scripting.executeScript(
                {
                  target: { tabId: tabs[0].id },
                  function: () => {
                    const videoIds = [];
                    const seenIds = new Set();
                    
                    // Find all video containers on homepage
                    const videoContainers = document.querySelectorAll(
                      'ytd-rich-item-renderer, ytd-video-renderer, ytd-grid-video-renderer, ytd-rich-grid-media, ytd-reel-item-renderer'
                    );
                    
                    videoContainers.forEach(container => {
                      const videoId = container.getAttribute('data-context-item-id') ||
                                     container.querySelector('[data-context-item-id]')?.getAttribute('data-context-item-id') ||
                                     container.querySelector('a[href*="/watch"]')?.href.match(/[?&]v=([^&]+)/)?.[1];
                      
                      if (videoId && videoId.length === 11 && !seenIds.has(videoId)) {
                        seenIds.add(videoId);
                        videoIds.push(videoId);
                      }
                    });
                    
                    return videoIds;
                  },
                },
                (results) => {
                  if (chrome.runtime.lastError) {
                    resolve([]);
                  } else {
                    resolve(results[0]?.result || []);
                  }
                }
              );
            });
            
            videoIds = injectionResult;
          } else if (response && response.videos) {
            // Extract video IDs from response
            videoIds = response.videos
              .filter(v => v.videoId && v.videoId.length === 11)
              .map(v => v.videoId);
          }
          
          // Step 2: Use YouTube API to get video titles
          if (videoIds.length === 0) {
            textResults.textContent = 'No video IDs found on this page.';
            return;
          }
          
          try {
            // Process in batches of 50 (YouTube API limit)
            const batches = [];
            for (let i = 0; i < videoIds.length; i += 50) {
              batches.push(videoIds.slice(i, i + 50));
            }
            
            const allTitles = [];
            
            for (let i = 0; i < batches.length; i++) {
              const batch = batches[i];
              textResults.textContent = `Loading videos... (${i + 1}/${batches.length} batches)`;
              
              try {
                const response = await youtubeAPI.getVideos(batch, 'snippet');
                
                if (response.items && response.items.length > 0) {
                  response.items.forEach(video => {
                    if (video.snippet && video.snippet.title) {
                      allTitles.push(video.snippet.title.trim());
                    }
                  });
                }
              } catch (error) {
                console.error('API batch error:', error);
              }
              
              // Rate limiting: wait between batches
              if (i < batches.length - 1) {
                await new Promise(resolve => setTimeout(resolve, 100));
              }
            }
            
            // Step 3: Display titles
            if (allTitles.length > 0) {
              displayVideos(allTitles);
            } else {
              textResults.textContent = 'No video titles found via API.';
            }
          } catch (error) {
            console.error('API error:', error);
            textResults.textContent = `Error: ${error.message}`;
          }
        });
      } else {
        textResults.textContent = 'This is not a YouTube page.';
      }
    });
  });
});
