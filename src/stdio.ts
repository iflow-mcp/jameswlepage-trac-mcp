#!/usr/bin/env node

/**
 * WordPress Trac MCP Server - Stdio Entry Point
 * This file provides stdio transport support for the MCP server
 */

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

// Create MCP server instance
const server = new Server(
  {
    name: "WordPress Trac",
    version: "1.0.0",
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

// Register tools
server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: "searchTickets",
        description: "Search for WordPress Trac tickets by keyword or filter expression. Returns ticket summaries with basic info.",
        inputSchema: {
          type: "object",
          properties: {
            query: {
              type: "string",
              description: "Search query for tickets (keywords or filter expressions like 'summary~=keyword')",
            },
            limit: {
              type: "number",
              description: "Maximum number of results to return (default: 10, max: 50)",
              default: 10,
            },
            status: {
              type: "string",
              description: "Filter by ticket status (e.g., 'open', 'closed', 'new')",
            },
            component: {
              type: "string",
              description: "Filter by component name (e.g., 'Administration', 'Posts, Post Types')",
            },
          },
          required: ["query"],
        },
      },
      {
        name: "getTicket",
        description: "Get detailed information about a specific WordPress Trac ticket including description, comments, and metadata.",
        inputSchema: {
          type: "object",
          properties: {
            id: {
              type: "number",
              description: "Trac ticket ID number",
            },
            includeComments: {
              type: "boolean",
              description: "Include ticket comments and discussion (default: true)",
              default: true,
            },
            commentLimit: {
              type: "number",
              description: "Maximum number of comments to return (default: 10, max: 50)",
              default: 10,
            },
          },
          required: ["id"],
        },
      },
      {
        name: "getChangeset",
        description: "Get information about a specific WordPress code changeset/commit including commit message, author, and diff.",
        inputSchema: {
          type: "object",
          properties: {
            revision: {
              type: "number",
              description: "SVN revision number (e.g., 58504)",
            },
            includeDiff: {
              type: "boolean",
              description: "Include diff content (default: true)",
              default: true,
            },
            diffLimit: {
              type: "number",
              description: "Maximum characters of diff to return (default: 2000, max: 10000)",
              default: 2000,
            },
          },
          required: ["revision"],
        },
      },
      {
        name: "getTimeline",
        description: "Get recent activity from WordPress Trac timeline including recent tickets, commits, and other events.",
        inputSchema: {
          type: "object",
          properties: {
            days: {
              type: "number",
              description: "Number of days to look back (default: 7, max: 30)",
              default: 7,
            },
            limit: {
              type: "number",
              description: "Maximum number of events to return (default: 20, max: 100)",
              default: 20,
            },
          },
        },
      },
      {
        name: "getTracInfo",
        description: "Get WordPress Trac metadata like components, milestones, priorities, and severities.",
        inputSchema: {
          type: "object",
          properties: {
            type: {
              type: "string",
              enum: ["components", "milestones", "priorities", "severities"],
              description: "Type of Trac information to retrieve",
            },
          },
          required: ["type"],
        },
      },
    ],
  };
});

// Tool implementations
async function searchTickets(args: any) {
  const { query, limit = 10, status, component } = args;
  
  try {
    const queryUrl = new URL('https://core.trac.wordpress.org/query');
    queryUrl.searchParams.set('format', 'csv');
    queryUrl.searchParams.set('max', Math.min(limit, 50).toString());
    
    if (query.includes('=') || query.includes('~')) {
      queryUrl.searchParams.set('summary', query);
    } else {
      queryUrl.searchParams.set('summary', `~${query}`);
    }
    
    if (status) {
      queryUrl.searchParams.set('status', status);
    }
    
    if (component) {
      queryUrl.searchParams.set('component', component);
    }

    const response = await fetch(queryUrl.toString(), {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; WordPress-Trac-MCP-Server/1.0)',
        'Accept': 'text/csv,text/plain,*/*',
        'Accept-Language': 'en-US,en;q=0.9',
      }
    });
    
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    }
    
    const csvData = await response.text();
    
    if (csvData.includes('<html>') || csvData.includes('403 Forbidden')) {
      const fallbackUrl = new URL('https://core.trac.wordpress.org/query');
      fallbackUrl.searchParams.set('format', 'csv');
      fallbackUrl.searchParams.set('max', Math.min(limit * 3, 100).toString());
      
      const fallbackResponse = await fetch(fallbackUrl.toString(), {
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; WordPress-Trac-MCP-Server/1.0)',
          'Accept': 'text/csv,text/plain,*/*',
          'Accept-Language': 'en-US,en;q=0.9',
        }
      });
      
      if (!fallbackResponse.ok) {
        throw new Error(`Fallback query failed: ${fallbackResponse.status} ${fallbackResponse.statusText}`);
      }
      
      const fallbackData = await fallbackResponse.text();
      if (fallbackData.includes('<html>') || fallbackData.includes('403 Forbidden')) {
        throw new Error('Access denied - both search and fallback queries returned HTML');
      }
      
      const allLines = fallbackData.trim().split('\n');
      const filteredLines = [allLines[0]];
      
      for (let i = 1; i < allLines.length && i < allLines.length; i++) {
        const line = allLines[i];
        if (line && line.toLowerCase().includes(query.toLowerCase())) {
          filteredLines.push(line);
          if (filteredLines.length > limit) break;
        }
      }
      
      const result = { csvData: filteredLines.join('\n'), wasFiltered: true };
      return processSearchResults(result, query);
    }
    
    return processSearchResults({ csvData, wasFiltered: false }, query);
  } catch (error) {
    return {
      results: [],
      query,
      error: error instanceof Error ? error.message : 'Unknown error',
    };
  }
}

function processSearchResults(result: any, query: string) {
  const lines = result.csvData.trim().split('\n');
  if (lines.length < 2) {
    throw new Error('No tickets found matching search criteria');
  }
  
  const tickets: any[] = [];
  
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i]?.trim();
    if (!line) continue;
    
    const values = [];
    let currentField = '';
    let inQuotes = false;
    
    for (let j = 0; j < line.length; j++) {
      const char = line[j];
      if (char === '"' && (j === 0 || line[j-1] === ',')) {
        inQuotes = true;
      } else if (char === '"' && inQuotes && (j === line.length - 1 || line[j+1] === ',')) {
        inQuotes = false;
      } else if (char === ',' && !inQuotes) {
        values.push(currentField.trim());
        currentField = '';
      } else {
        currentField += char;
      }
    }
    values.push(currentField.trim());
    
    if (values.length >= 2 && values[0] && !isNaN(parseInt(values[0]))) {
      const ticket = {
        id: parseInt(values[0]),
        title: values[1] || '',
        text: `#${values[0]}: ${values[1] || 'No summary'}\nStatus: ${values[2] || 'unknown'}\nOwner: ${values[3] || 'unassigned'}\nType: ${values[4] || 'unknown'}\nPriority: ${values[5] || 'unknown'}\nMilestone: ${values[6] || 'none'}`,
        url: `https://core.trac.wordpress.org/ticket/${values[0]}`,
        metadata: {
          status: values[2] || 'unknown',
          owner: values[3] || 'unassigned',
          type: values[4] || 'unknown',
          priority: values[5] || 'unknown',
          milestone: values[6] || 'none',
        },
      };
      
      tickets.push(ticket);
    }
  }

  return {
    results: tickets,
    query,
    totalFound: tickets.length,
    returned: tickets.length,
    note: result.wasFiltered ? 'Results filtered client-side due to search API limitations' : undefined,
  };
}

async function getTicket(args: any) {
  const { id, includeComments = true } = args;
  
  try {
    const searchUrl = new URL('https://core.trac.wordpress.org/query');
    searchUrl.searchParams.set('format', 'csv');
    searchUrl.searchParams.set('id', id.toString());
    searchUrl.searchParams.set('max', '1');
    
    const response = await fetch(searchUrl.toString(), {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; WordPress-Trac-MCP-Server/1.0)',
        'Accept': 'text/csv,text/plain,*/*',
      }
    });
    
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    }
    
    const csvData = await response.text();
    const lines = csvData.replace(/^\uFEFF/, '').trim().split(/\r?\n/);
    if (lines.length < 2) {
      throw new Error(`Ticket ${id} not found`);
    }
    
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i]?.trim();
      if (!line) continue;
      
      const values = [];
      let currentField = '';
      let inQuotes = false;
      let escapeNext = false;
      
      for (let j = 0; j < line.length; j++) {
        const char = line[j];
        
        if (escapeNext) {
          currentField += char;
          escapeNext = false;
          continue;
        }
        
        if (char === '\\') {
          escapeNext = true;
          continue;
        }
        
        if (char === '"') {
          if (inQuotes) {
            if (j + 1 < line.length && line[j + 1] === '"') {
              currentField += '"';
              j++;
            } else {
              inQuotes = false;
            }
          } else {
            inQuotes = true;
          }
        } else if (char === ',' && !inQuotes) {
          values.push(currentField.trim());
          currentField = '';
        } else {
          currentField += char;
        }
      }
      values.push(currentField.trim());
      
      if (values.length >= 2 && values[0] && !isNaN(parseInt(values[0]))) {
        const ticketId = parseInt(values[0]);
        if (ticketId === id) {
          const ticket = {
            id: parseInt(values[0]),
            summary: values[1] || '',
            owner: values[2] || '',
            type: values[3] || '',
            status: values[4] || '',
            priority: values[5] || '',
            milestone: values[6] || '',
            reporter: '',
            description: 'Full description not available in search query. Visit the ticket URL for complete details.',
            component: '',
            version: '',
            severity: '',
            resolution: '',
            keywords: '',
            cc: '',
            focuses: '',
          };

          let comments: any[] = [];
          
          if (includeComments) {
            comments = [{
              author: 'system',
              timestamp: new Date().toISOString(),
              comment: 'Comment history not available through CSV API. Visit the ticket URL for full discussion.',
            }];
          }

          return {
            id: id,
            title: `#${id}: ${ticket.summary}`,
            text: `Ticket #${id}: ${ticket.summary}\n\nStatus: ${ticket.status}\nComponent: ${ticket.component}\nPriority: ${ticket.priority}\nType: ${ticket.type}\nReporter: ${ticket.reporter}\nOwner: ${ticket.owner}\nMilestone: ${ticket.milestone}\nVersion: ${ticket.version}\nKeywords: ${ticket.keywords}\n\nDescription:\n${ticket.description}\n\nFor full discussion and comments, visit: https://core.trac.wordpress.org/ticket/${id}`,
            url: `https://core.trac.wordpress.org/ticket/${id}`,
            metadata: {
              ticket,
              comments,
              totalComments: comments.length,
            },
          };
        }
      }
    }
    
    throw new Error(`Ticket ${id} not found`);
  } catch (error) {
    return {
      id: id,
      title: `Error loading ticket ${id}`,
      text: `Error: ${error instanceof Error ? error.message : 'Unknown error'}`,
      url: `https://core.trac.wordpress.org/ticket/${id}`,
      metadata: { error: true },
    };
  }
}

async function getChangeset(args: any) {
  const { revision, includeDiff = true, diffLimit = 2000 } = args;
  
  try {
    const changesetUrl = `https://core.trac.wordpress.org/changeset/${revision}`;
    
    const response = await fetch(changesetUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36'
      }
    });

    if (!response.ok) {
      throw new Error(`Changeset ${revision} not found`);
    }

    const html = await response.text();
    
    const messageMatch = html.match(/<dd class="message[^\"]*\"[^>]*>\s*<p[^>]*>(.*?)<\/p>/s) || 
                        html.match(/<dd class="message[^\"]*\"[^>]*>(.*?)<\/dd>/s) ||
                        html.match(/<div class="message\"[^>]*>\s*<p[^>]*>(.*?)<\/p>/s) || 
                        html.match(/<div class="message\"[^>]*>(.*?)<\/div>/s);
    const authorMatch = html.match(/<dd class="author\"[^>]*><span class="trac-author\"[^>]*>(.*?)<\/span><\/dd>/s) ||
                       html.match(/<dt class="property author">Author:<\/dt>\s*<dd class="author\">(.*?)<\/dd>/s) ||
                       html.match(/<dt>Author:<\/dt>\s*<dd>(.*?)<\/dd>/s);
    const dateMatch = html.match(/<dd class="date\"[^>]*>(.*?)<\/dd>/s) ||
                     html.match(/<dt class="property date">Date:<\/dt>\s*<dd class="date\">(.*?)<\/dd>/s) ||
                     html.match(/<dt>Date:<\/dt>\s*<dd>(.*?)<\/dd>/s);
    
    const changeset: any = {
      revision,
      author: authorMatch?.[1] ? authorMatch[1].replace(/<[^>]*>/g, '').trim() : '',
      date: dateMatch?.[1] ? dateMatch[1].replace(/<[^>]*>/g, '').trim() : '',
      message: messageMatch?.[1] ? messageMatch[1].replace(/<[^>]*>/g, '').trim() : '',
      files: [] as string[],
      diff: '',
    };

    const fileMatches = html.match(/<h2[^>]*>Files:<\/h2>([\s\S]*?)<\/div>/) ||
                       html.match(/<div class="files\"[^>]*>([\s\S]*?)<\/div>/) ||
                       html.match(/<div[^>]*class="[^"]*files[^"]*\"[^>]*>([\s\S]*?)<\/div>/);
    if (fileMatches?.[1]) {
      const fileListHtml = fileMatches[1];
      const filePathMatches = fileListHtml.match(/<a[^>]*href="[^"]*\/browser\/[^\"]*\"[^>]*>(.*?)<\/a>/g) ||
                             fileListHtml.match(/<a[^>]*href="[^"]*\"[^>]*>(.*?)<\/a>/g) ||
                             fileListHtml.match(/<li[^>]*>(.*?)<\/li>/g);
      if (filePathMatches) {
        changeset.files = filePathMatches
          .map(match => match.replace(/<[^>]*>/g, '').trim())
          .filter(path => path && !path.includes('(') && !path.includes('modified') && !path.includes('added') && !path.includes('deleted'))
          .slice(0, 20);
      }
    }

    if (includeDiff) {
      try {
        const diffUrl = `${changesetUrl}?format=diff`;
        const diffResponse = await fetch(diffUrl, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36'
          }
        });

        if (diffResponse.ok) {
          let diffText = await diffResponse.text();
          const maxDiffLength = Math.min(diffLimit, 10000);
          if (diffText.length > maxDiffLength) {
            diffText = diffText.substring(0, maxDiffLength) + '\n... [diff truncated] ...';
          }
          changeset.diff = diffText;
        }
      } catch (error) {
        console.warn('Failed to load diff:', error);
      }
    }

    return {
      id: revision.toString(),
      title: `r${revision}: ${changeset.message}`,
      text: `Changeset r${revision}\nAuthor: ${changeset.author}\nDate: ${changeset.date}\n\nMessage:\n${changeset.message}\n\nFiles changed: ${changeset.files.length}\n${changeset.files.slice(0, 10).join('\n')}${changeset.files.length > 10 ? '\n...' : ''}\n\n${changeset.diff ? `Diff:\n${changeset.diff}` : 'No diff available'}`,
      url: changesetUrl,
      metadata: {
        changeset,
        totalFiles: changeset.files.length,
      },
    };
  } catch (error) {
    return {
      id: revision.toString(),
      title: `Error loading changeset ${revision}`,
      text: `Error: ${error instanceof Error ? error.message : 'Unknown error'}`,
      url: `https://core.trac.wordpress.org/changeset/${revision}`,
      metadata: { error: true },
    };
  }
}

async function getTimeline(args: any) {
  const { days = 7, limit = 20 } = args;
  
  try {
    const timelineUrl = `https://core.trac.wordpress.org/timeline?from=${days}%2Bdays+ago&max=${Math.min(limit, 100)}&format=rss`;
    
    const response = await fetch(timelineUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36'
      }
    });

    if (!response.ok) {
      throw new Error(`Failed to fetch timeline: ${response.statusText}`);
    }

    const rssText = await response.text();
    const itemMatches = rssText.match(/<item>([\s\S]*?)<\/item>/g);
    const events: any[] = [];
    
    if (itemMatches) {
      for (const itemMatch of itemMatches) {
        let titleMatch = itemMatch.match(/<title><!\[CDATA\[(.*?)\]\]><\/title>/s);
        let linkMatch = itemMatch.match(/<link>(.*?)<\/link>/s);
        let descMatch = itemMatch.match(/<description><!\[CDATA\[(.*?)\]\]><\/description>/s);
        let dateMatch = itemMatch.match(/<pubDate>(.*?)<\/pubDate>/s);
        let creatorMatch = itemMatch.match(/<dc:creator>(.*?)<\/dc:creator>/s);
        
        if (!titleMatch) {
          titleMatch = itemMatch.match(/<title>(.*?)<\/title>/s);
        }
        if (!descMatch) {
          descMatch = itemMatch.match(/<description>(.*?)<\/description>/s);
        }
        
        if (titleMatch && linkMatch) {
          const title = titleMatch[1]?.trim() || 'Unknown Event';
          const link = linkMatch[1]?.trim() || '';
          const description = descMatch ? descMatch[1]?.replace(/<[^>]*>/g, '').trim() : '';
          const date = dateMatch ? dateMatch[1]?.trim() : '';
          const creator = creatorMatch ? creatorMatch[1]?.trim() : '';
          
          events.push({
            id: link || `event-${events.length}`,
            title,
            text: `${title}\n\nAuthor: ${creator || 'Unknown'}\nDate: ${date || 'Unknown'}\n\n${description || 'No description available'}`,
            url: link,
            metadata: {
              date,
              author: creator,
              description,
            },
          });
        }
      }
    }

    return {
      results: events,
      totalEvents: events.length,
      daysBack: days,
      timelineUrl: 'https://core.trac.wordpress.org/timeline',
    };
  } catch (error) {
    return {
      results: [],
      error: error instanceof Error ? error.message : 'Unknown error',
      daysBack: days,
      timelineUrl: 'https://core.trac.wordpress.org/timeline',
    };
  }
}

async function getTracInfo(args: any) {
  const { type } = args;
  
  try {
    let data: any = {};
    let uniqueValues = new Set<string>();
    
    const queryUrl = new URL('https://core.trac.wordpress.org/query');
    queryUrl.searchParams.set('format', 'csv');
    queryUrl.searchParams.set('max', '1000');
    
    const response = await fetch(queryUrl.toString(), {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; WordPress-Trac-MCP-Server/1.0)',
        'Accept': 'text/csv,text/plain,*/*',
        'Accept-Language': 'en-US,en;q=0.9',
      }
    });
    
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    }
    
    const csvData = await response.text();
    const lines = csvData.replace(/^\uFEFF/, '').trim().split('\n');
    const headers = (lines[0] || '').split(',').map(h => h.replace(/"/g, '').trim());
    
    let columnIndex = -1;
    switch (type) {
      case "components":
        throw new Error(`Components list not available in default query. Try using the search function instead.`);
      case "milestones":
        columnIndex = headers.indexOf('Milestone');
        break;
      case "priorities":
        columnIndex = headers.indexOf('Priority');
        break;
      case "severities":
        throw new Error(`Severities list not available in default query. Try using the search function instead.`);
      case "types":
        columnIndex = headers.indexOf('Type');
        break;
      case "statuses":
        columnIndex = headers.indexOf('Status');
        break;
      default:
        throw new Error(`Unknown info type: ${type}. Available types: milestones, priorities, types, statuses`);
    }
    
    if (columnIndex === -1) {
      throw new Error(`Column not found for type: ${type}. Available columns: ${headers.join(', ')}`);
    }
    
    for (let i = 1; i < lines.length && lines[i]; i++) {
      const line = lines[i]?.trim();
      if (!line) continue;
      
      const values = [];
      let currentField = '';
      let inQuotes = false;
      let escapeNext = false;
      
      for (let j = 0; j < line.length; j++) {
        const char = line[j];
        
        if (escapeNext) {
          currentField += char;
          escapeNext = false;
          continue;
        }
        
        if (char === '\\') {
          escapeNext = true;
          continue;
        }
        
        if (char === '"') {
          if (inQuotes) {
            if (j + 1 < line.length && line[j + 1] === '"') {
              currentField += '"';
              j++;
            } else {
              inQuotes = false;
            }
          } else {
            inQuotes = true;
          }
        } else if (char === ',' && !inQuotes) {
          values.push(currentField.trim());
          currentField = '';
        } else {
          currentField += char;
        }
      }
      values.push(currentField.trim());
      
      if (values[columnIndex]?.trim()) {
        uniqueValues.add(values[columnIndex]?.trim() || '');
      }
    }
    
    data = Array.from(uniqueValues).sort();

    return {
      id: type,
      title: `WordPress Trac ${type}`,
      text: `${type.charAt(0).toUpperCase() + type.slice(1)} available in WordPress Trac:\n\n${data.join('\n')}`,
      url: 'https://core.trac.wordpress.org/',
      metadata: {
        type,
        data,
        total: data.length,
      },
    };
  } catch (error) {
    return {
      id: type,
      title: `Error loading ${type}`,
      text: `Error: ${error instanceof Error ? error.message : 'Unknown error'}. Available types: components, milestones, priorities, severities, types, statuses`,
      url: 'https://core.trac.wordpress.org/',
      metadata: { error: true },
    };
  }
}

// Handle tool calls
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;
  
  try {
    let result;
    
    switch (name) {
      case "searchTickets":
        result = await searchTickets(args);
        break;
      case "getTicket":
        result = await getTicket(args);
        break;
      case "getChangeset":
        result = await getChangeset(args);
        break;
      case "getTimeline":
        result = await getTimeline(args);
        break;
      case "getTracInfo":
        result = await getTracInfo(args);
        break;
      default:
        throw new Error(`Unknown tool: ${name}`);
    }

    return {
      content: [{
        type: "text",
        text: JSON.stringify(result, null, 2)
      }],
    };
  } catch (error) {
    return {
      content: [{
        type: "text",
        text: JSON.stringify({
          error: error instanceof Error ? error.message : 'Unknown error'
        }, null, 2)
      }],
      isError: true,
    };
  }
});

// Start server
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('WordPress Trac MCP Server running on stdio');
}

main().catch((error) => {
  console.error('Server error:', error);
  process.exit(1);
});