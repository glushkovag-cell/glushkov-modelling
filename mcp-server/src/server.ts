import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { config } from "./lib/config.js";
import { instrumentToolCalls } from "./lib/usage-log.js";
import { registerListBuilds } from "./tools/list-builds.js";
import { registerListModelSlugs } from "./tools/list-model-slugs.js";
import { registerGetProjectStatus } from "./tools/get-project-status.js";
import { registerGetBuildDetails } from "./tools/get-build-details.js";
import { registerListGalleryPhotos } from "./tools/list-gallery-photos.js";
import { registerSearchContent } from "./tools/search-content.js";
import { registerGetTutorials } from "./tools/get-tutorials.js";
import { registerGetTutorialByTitle } from "./tools/get-tutorial-by-title.js";
import { registerSearchTutorialContent } from "./tools/search-tutorial-content.js";
import { registerListTutorialTaxonomy } from "./tools/list-tutorial-taxonomy.js";
import { registerCalculateRopeDiameter } from "./tools/calculate-rope-diameter.js";
import { registerFindRopeThreads } from "./tools/find-rope-threads.js";
import { registerListRopeThreads } from "./tools/list-rope-threads.js";
import { registerListRiggingProfiles } from "./tools/list-rigging-profiles.js";
import { registerGetRiggingProfile } from "./tools/get-rigging-profile.js";
import { registerCalculateRiggingDiameters } from "./tools/calculate-rigging-diameters.js";
import { registerGetPlankingCalculatorGuide } from "./tools/get-planking-calculator-guide.js";
import { registerCalculatePlanking } from "./tools/calculate-planking.js";
import { registerGetPlankingPlankTemplate } from "./tools/get-planking-plank-template.js";

/**
 * Создаёт новый экземпляр McpServer с зарегистрированными read-only
 * инструментами для доступа к данным glushkov-modelling.com.
 *
 * Порядок регистрации соответствует рекомендованному порядку реализации
 * из плана: сначала простые GraphQL-запросы, затем более сложные.
 */
export function createMcpServer(): McpServer {
  const server = new McpServer(
    {
      name: "glushkov-modelling-mcp-server",
      version: "0.8.0",
    },
    { capabilities: { tools: {} } },
  );

  // До регистрации инструментов: обёртка перехватывает registerTool.
  instrumentToolCalls(server, { enabled: config.usageLogEnabled });

  registerListBuilds(server);
  registerListModelSlugs(server);
  registerGetProjectStatus(server);
  registerGetBuildDetails(server);
  registerListGalleryPhotos(server);
  registerSearchContent(server);
  registerGetTutorials(server);
  registerGetTutorialByTitle(server);
  registerSearchTutorialContent(server);
  registerListTutorialTaxonomy(server);
  registerCalculateRopeDiameter(server);
  registerFindRopeThreads(server);
  registerListRopeThreads(server);
  registerListRiggingProfiles(server);
  registerGetRiggingProfile(server);
  registerCalculateRiggingDiameters(server);
  registerGetPlankingCalculatorGuide(server);
  registerCalculatePlanking(server);
  registerGetPlankingPlankTemplate(server);

  return server;
}
