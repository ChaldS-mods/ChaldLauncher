/**
 * Chald Studio project model and starter templates.
 *
 * Projects are kept in the renderer's local storage for now; the file map is portable, so a later
 * backend can persist the exact same shape without changing the editor.
 */

export type StudioTemplateId =
  | 'fabric'
  | 'forge'
  | 'neoforge'
  | 'quilt'
  | 'bukkit'
  | 'velocity'
  | 'bungee'
  | 'launcher'
  | 'resourcepack'
  | 'blank';

export interface StudioTemplate {
  id: StudioTemplateId;
  icon: string;
  files: Record<string, string>;
}

export interface StudioProject {
  id: string;
  name: string;
  template: StudioTemplateId;
  createdAt: number;
  updatedAt: number;
  files: Record<string, string>;
}

export function studioSlug(name: string): string {
  const s = name.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 28);
  return s || 'project';
}

export function studioClassName(name: string): string {
  const parts = name.replace(/[^A-Za-z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  const joined = parts.map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join('');
  const cls = joined.replace(/[^A-Za-z0-9]/g, '') || 'MyProject';
  return /^[A-Za-z]/.test(cls) ? cls : 'My' + cls;
}

function render(source: string, name: string, forPath = false): string {
  const slug = studioSlug(name);
  const pkg = forPath ? 'com/chald/' + slug : 'com.chald.' + slug;
  return source
    .replaceAll('{{NAME}}', name)
    .replaceAll('{{SLUG}}', slug)
    .replaceAll('{{CLASS}}', studioClassName(name))
    .replaceAll('{{PACKAGE}}', pkg);
}

const FABRIC: StudioTemplate = {
  id: 'fabric',
  icon: 'cube',
  files: {
    'README.md': `# {{NAME}}

Fabric-мод, созданный в Chald Studio.

## Сборка

\`\`\`bash
gradlew build
\`\`\`

Готовый JAR будет в \`build/libs/\`. Положи его в папку \`mods\` инстанса.
`,
    'settings.gradle': `rootProject.name = '{{SLUG}}'
`,
    'gradle.properties': `org.gradle.jvmargs=-Xmx1G
`,
    'build.gradle': `plugins {
    id 'fabric-loom' version '1.7-SNAPSHOT'
}

version = '0.1.0'
group = 'com.chald'

repositories {
    mavenCentral()
}

dependencies {
    minecraft 'com.mojang:minecraft:1.21.1'
    mappings loom.officialMojangMappings()
    modImplementation 'net.fabricmc:fabric-loader:0.16.2'
}

tasks.withType(JavaCompile).configureEach {
    options.encoding = 'UTF-8'
}
`,
    'src/main/java/{{PACKAGE}}/{{CLASS}}.java': `package {{PACKAGE}};

import net.fabricmc.api.ModInitializer;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

public class {{CLASS}} implements ModInitializer {
    public static final String MOD_ID = "{{SLUG}}";
    public static final Logger LOGGER = LoggerFactory.getLogger(MOD_ID);

    @Override
    public void onInitialize() {
        LOGGER.info("{{NAME}} загружен");
    }
}
`,
    'src/main/resources/fabric.mod.json': `{
  "schemaVersion": 1,
  "id": "{{SLUG}}",
  "version": "0.1.0",
  "name": "{{NAME}}",
  "environment": "*",
  "entrypoints": {
    "main": [ "{{PACKAGE}}.{{CLASS}}" ]
  },
  "depends": {
    "fabricloader": ">=0.15",
    "minecraft": ">=1.21"
  }
}
`,
  },
};

const FORGE: StudioTemplate = {
  id: 'forge',
  icon: 'layers',
  files: {
    'README.md': `# {{NAME}}

Forge-мод, созданный в Chald Studio. Для сборки открой папку проектом в IDE с ForgeGradle.

\`\`\`bash
gradlew build
\`\`\`
`,
    'settings.gradle': `rootProject.name = '{{SLUG}}'
`,
    'build.gradle': `buildscript {
    repositories {
        maven { url = 'https://maven.minecraftforge.net' }
        mavenCentral()
    }
    dependencies {
        classpath 'net.minecraftforge.gradle:ForgeGradle:6.0.24'
    }
}

apply plugin: 'net.minecraftforge.gradle'
apply plugin: 'java'

version = '0.1.0'
group = '{{PACKAGE}}'

minecraft {
    mappings channel: 'official', version: '1.20.1'
}

dependencies {
    minecraft 'net.minecraftforge:forge:1.20.1-47.2.0'
}
`,
    'src/main/java/{{PACKAGE}}/{{CLASS}}.java': `package {{PACKAGE}};

import net.minecraftforge.fml.common.Mod;
import org.apache.logging.log4j.LogManager;
import org.apache.logging.log4j.Logger;

@Mod("{{SLUG}}")
public class {{CLASS}} {
    public static final Logger LOGGER = LogManager.getLogger("{{NAME}}");

    public {{CLASS}}() {
        LOGGER.info("{{NAME}} загружен");
    }
}
`,
    'src/main/resources/META-INF/mods.toml': `modLoader = "javafml"
loaderVersion = "[47,)"

[[mods]]
modId = "{{SLUG}}"
version = "0.1.0"
displayName = "{{NAME}}"
description = "Мод, созданный в Chald Studio"
`,
  },
};

const NEOFORGE: StudioTemplate = {
  id: 'neoforge',
  icon: 'layers',
  files: {
    'README.md': `# {{NAME}}

NeoForge-мод, созданный в Chald Studio.

Chald Studio скачивает официальный \`neoforge-universal\` из Maven NeoForge и компилирует проект локальным JDK.
Для разработки с полным доступом к Minecraft-коду используй NeoGradle — конфигурация в \`build.gradle\` ниже.

## Сборка в Studio

Нажми «Компилировать» или «Собрать». Готовый JAR появится в \`build/\`.

## Сборка через NeoGradle

\`\`\`bash
gradlew build
\`\`\`
`,
    'settings.gradle': `pluginManagement {
    repositories {
        maven { url = 'https://maven.neoforged.net/releases' }
        gradlePluginPortal()
    }
}

rootProject.name = '{{SLUG}}'
`,
    'build.gradle': `plugins {
    id 'java'
    id 'net.neoforged.moddev' version '2.0.107'
}

version = '0.1.0'
group = '{{PACKAGE}}'

neoForge {
    version = '21.1.194'
    addModdingDependenciesTo(sourceSets.main)

    mods {
        '{{SLUG}}' {
            sourceSet(sourceSets.main)
        }
    }
}

tasks.withType(JavaCompile).configureEach {
    options.encoding = 'UTF-8'
}
`,
    'src/main/java/{{PACKAGE}}/{{CLASS}}.java': `package {{PACKAGE}};

import net.neoforged.fml.common.Mod;
import org.apache.logging.log4j.LogManager;
import org.apache.logging.log4j.Logger;

@Mod("{{SLUG}}")
public class {{CLASS}} {
    public static final String MOD_ID = "{{SLUG}}";
    public static final Logger LOGGER = LogManager.getLogger("{{NAME}}");

    public {{CLASS}}() {
        LOGGER.info("{{NAME}} загружен");
    }
}
`,
    'src/main/resources/META-INF/neoforge.mods.toml': `modLoader = "javafml"
loaderVersion = "[4,)"
license = "ALL-RIGHTS-RESERVED"

[[mods]]
modId = "{{SLUG}}"
version = "0.1.0"
displayName = "{{NAME}}"
description = "Мод, созданный в Chald Studio"
`,
    'src/main/resources/pack.mcmeta': `{
  "pack": {
    "pack_format": 48,
    "description": "{{NAME}}"
  }
}
`,
  },
};

const QUILT: StudioTemplate = {
  id: 'quilt',
  icon: 'cube',
  files: {
    'README.md': `# {{NAME}}

Quilt-мод, созданный в Chald Studio.

Chald Studio скачивает официальный \`quilt-loader\` из Maven Quilt и компилирует проект локальным JDK.
Готовый JAR из папки \`build/\` положи в \`mods\` инстанса с Quilt.
`,
    'settings.gradle': `rootProject.name = '{{SLUG}}'
`,
    'build.gradle': `plugins {
    id 'org.quiltmc.loom' version '1.7-SNAPSHOT'
}

version = '0.1.0'
group = 'com.chald'

repositories {
    mavenCentral()
}

dependencies {
    minecraft 'com.mojang:minecraft:1.21.1'
    mappings loom.officialMojangMappings()
    modImplementation 'org.quiltmc:quilt-loader:0.30.2'
}

tasks.withType(JavaCompile).configureEach {
    options.encoding = 'UTF-8'
}
`,
    'src/main/java/{{PACKAGE}}/{{CLASS}}.java': `package {{PACKAGE}};

import net.fabricmc.api.ModInitializer;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

public class {{CLASS}} implements ModInitializer {
    public static final String MOD_ID = "{{SLUG}}";
    public static final Logger LOGGER = LoggerFactory.getLogger(MOD_ID);

    @Override
    public void onInitialize() {
        LOGGER.info("{{NAME}} загружен (Quilt)");
    }
}
`,
    'src/main/resources/quilt.mod.json': `{
  "schemaVersion": 1,
  "quilt_loader": {
    "group": "{{PACKAGE}}",
    "id": "{{SLUG}}",
    "version": "0.1.0",
    "metadata": {
      "name": "{{NAME}}",
      "description": "Мод, созданный в Chald Studio"
    },
    "entrypoints": [
      {
        "value": "{{PACKAGE}}.{{CLASS}}"
      }
    ],
    "depends": [
      { "id": "quilt_loader", "versions": ">=0.30.0" },
      { "id": "minecraft", "versions": ">=1.21" }
    ]
  }
}
`,
  },
};

const BUKKIT: StudioTemplate = {
  id: 'bukkit',
  icon: 'puzzle',
  files: {
    'README.md': `# {{NAME}}

Плагин для Paper/Spigot. Собери JAR через Maven и положи его в папку \`plugins\` сервера.

\`\`\`bash
mvn package
\`\`\`
`,
    'pom.xml': `<?xml version="1.0" encoding="UTF-8"?>
<project xmlns="http://maven.apache.org/POM/4.0.0"
         xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
         xsi:schemaLocation="http://maven.apache.org/POM/4.0.0 https://maven.apache.org/xsd/maven-4.0.0.xsd">
  <modelVersion>4.0.0</modelVersion>
  <groupId>{{PACKAGE}}</groupId>
  <artifactId>{{SLUG}}</artifactId>
  <version>0.1.0</version>
  <packaging>jar</packaging>

  <properties>
    <maven.compiler.release>17</maven.compiler.release>
    <project.build.sourceEncoding>UTF-8</project.build.sourceEncoding>
  </properties>

  <repositories>
    <repository>
      <id>papermc</id>
      <url>https://repo.papermc.io/repository/maven-public/</url>
    </repository>
  </repositories>

  <dependencies>
    <dependency>
      <groupId>io.papermc.paper</groupId>
      <artifactId>paper-api</artifactId>
      <version>1.21.1-R0.1-SNAPSHOT</version>
      <scope>provided</scope>
    </dependency>
  </dependencies>
</project>
`,
    'src/main/java/{{PACKAGE}}/{{CLASS}}.java': `package {{PACKAGE}};

import org.bukkit.plugin.java.JavaPlugin;

public class {{CLASS}} extends JavaPlugin {
    @Override
    public void onEnable() {
        getLogger().info("{{NAME}} включён");
    }

    @Override
    public void onDisable() {
        getLogger().info("{{NAME}} выключен");
    }
}
`,
    'src/main/resources/plugin.yml': `name: {{NAME}}
version: 0.1.0
main: {{PACKAGE}}.{{CLASS}}
api-version: 1.21
description: Плагин, созданный в Chald Studio
`,
  },
};

const VELOCITY: StudioTemplate = {
  id: 'velocity',
  icon: 'globe',
  files: {
    'README.md': `# {{NAME}}

Плагин Velocity, созданный в Chald Studio.

Chald Studio скачивает официальный \`velocity-api\` из Paper Maven и компилирует проект локальным JDK.
Готовый JAR из папки \`build/\` положи в \`plugins\` прокси-сервера.
`,
    'pom.xml': `<?xml version="1.0" encoding="UTF-8"?>
<project xmlns="http://maven.apache.org/POM/4.0.0"
         xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
         xsi:schemaLocation="http://maven.apache.org/POM/4.0.0 https://maven.apache.org/xsd/maven-4.0.0.xsd">
  <modelVersion>4.0.0</modelVersion>
  <groupId>{{PACKAGE}}</groupId>
  <artifactId>{{SLUG}}</artifactId>
  <version>0.1.0</version>
  <packaging>jar</packaging>

  <properties>
    <maven.compiler.release>17</maven.compiler.release>
    <project.build.sourceEncoding>UTF-8</project.build.sourceEncoding>
  </properties>

  <repositories>
    <repository>
      <id>papermc</id>
      <url>https://repo.papermc.io/repository/maven-public/</url>
    </repository>
  </repositories>

  <dependencies>
    <dependency>
      <groupId>com.velocitypowered</groupId>
      <artifactId>velocity-api</artifactId>
      <version>3.4.0</version>
      <scope>provided</scope>
    </dependency>
  </dependencies>
</project>
`,
    'src/main/java/{{PACKAGE}}/{{CLASS}}.java': `package {{PACKAGE}};

import com.velocitypowered.api.plugin.Plugin;

@Plugin(
    id = "{{SLUG}}",
    name = "{{NAME}}",
    version = "0.1.0",
    description = "Плагин, созданный в Chald Studio",
    authors = { "Chald Studio" }
)
public class {{CLASS}} {
    public {{CLASS}}() {
        System.out.println("{{NAME}} загружен");
    }
}
`,
    'src/main/resources/velocity-plugin.json': `{
  "id": "{{SLUG}}",
  "name": "{{NAME}}",
  "version": "0.1.0",
  "main": "{{PACKAGE}}.{{CLASS}}",
  "authors": ["Chald Studio"]
}
`,
  },
};

const BUNGEE: StudioTemplate = {
  id: 'bungee',
  icon: 'globe',
  files: {
    'README.md': `# {{NAME}}

Плагин BungeeCord, созданный в Chald Studio.

Chald Studio скачивает официальный \`bungeecord-api\` из Paper Maven и компилирует проект локальным JDK.
Готовый JAR из папки \`build/\` положи в \`plugins\` прокси-сервера.
`,
    'pom.xml': `<?xml version="1.0" encoding="UTF-8"?>
<project xmlns="http://maven.apache.org/POM/4.0.0"
         xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
         xsi:schemaLocation="http://maven.apache.org/POM/4.0.0 https://maven.apache.org/xsd/maven-4.0.0.xsd">
  <modelVersion>4.0.0</modelVersion>
  <groupId>{{PACKAGE}}</groupId>
  <artifactId>{{SLUG}}</artifactId>
  <version>0.1.0</version>
  <packaging>jar</packaging>

  <properties>
    <maven.compiler.release>17</maven.compiler.release>
    <project.build.sourceEncoding>UTF-8</project.build.sourceEncoding>
  </properties>

  <repositories>
    <repository>
      <id>papermc</id>
      <url>https://repo.papermc.io/repository/maven-public/</url>
    </repository>
  </repositories>

  <dependencies>
    <dependency>
      <groupId>net.md-5</groupId>
      <artifactId>bungeecord-api</artifactId>
      <version>1.21-R0.4</version>
      <scope>provided</scope>
    </dependency>
  </dependencies>
</project>
`,
    'src/main/java/{{PACKAGE}}/{{CLASS}}.java': `package {{PACKAGE}};

import net.md_5.bungee.api.plugin.Plugin;

public class {{CLASS}} extends Plugin {
    @Override
    public void onEnable() {
        getLogger().info("{{NAME}} включён");
    }

    @Override
    public void onDisable() {
        getLogger().info("{{NAME}} выключен");
    }
}
`,
    'src/main/resources/plugin.yml': `name: {{NAME}}
version: 0.1.0
main: {{PACKAGE}}.{{CLASS}}
api-version: 1.21
description: Плагин, созданный в Chald Studio
`,
  },
};

const LAUNCHER: StudioTemplate = {
  id: 'launcher',
  icon: 'terminal',
  files: {
    'README.md': `# {{NAME}}

Плагин ChaldLauncher. После сохранения проекта он загружается в лаунчер автоматически.

В \`activate(api)\` доступен полностью рабочий API:
- \`api.log(...)\` — строка в журнал плагинов (вкладка «Плагины»);
- \`api.notify(text)\` — уведомление в лаунчере;
- \`api.registerTab({ id, title, icon, html, onMount })\` — вкладка на странице «Плагины»;
- \`api.registerCommand({ id, title, run })\` — кнопка-команда там же;
- \`api.registerPage({ id, title, icon, html, onMount })\` — вкладка в боковом меню;
- \`api.on(event, handler)\` / \`api.off(event, handler)\` / \`api.emit(event, payload)\` — события лаунчера и других плагинов;
- \`api.storage.get/set/remove/keys/clear\` — изолированное хранилище плагина;
- \`api.navigate(page)\` / \`api.openPage(viewId)\` — навигация;
- \`api.getState()\` — снимок состояния лаунчера.

События лаунчера: \`game:status\`, \`game:log\`, \`auth:changed\`, \`page\`, \`settings\`, \`instance\`.
`,
    'plugin.json': `{
  "id": "{{SLUG}}",
  "name": "{{NAME}}",
  "version": "0.1.0",
  "apiVersion": 1,
  "main": "index.js"
}
`,
    'index.js': `let cleanup = [];

export default {
  id: '{{SLUG}}',
  name: '{{NAME}}',
  version: '0.1.0',

  activate(api) {
    api.log('{{NAME}} активирован');
    const clicks = Number(api.storage.get('clicks') ?? '0');

    cleanup.push(api.registerTab({
      id: 'hello',
      title: 'Привет',
      icon: 'send',
      html: '<div class="plugin-card"><h3>{{NAME}}</h3><p>Нажатий: <strong data-count>' + clicks + '</strong></p><button type="button" class="btn btn--primary" data-action="hello">Сказать привет</button></div>',
      onMount(root) {
        root.querySelector('[data-action="hello"]')?.addEventListener('click', () => {
          const next = Number(api.storage.get('clicks') ?? '0') + 1;
          api.storage.set('clicks', String(next));
          const counter = root.querySelector('[data-count]');
          if (counter) counter.textContent = String(next);
          api.log('Кнопка плагина нажата: ' + next);
          api.emit('{{SLUG}}:hello', { count: next });
          api.notify('Привет из {{NAME}}!');
        });
      },
    }));

    cleanup.push(api.registerCommand({
      id: 'hello',
      title: 'Привет от {{NAME}}',
      run: () => api.notify('Привет из {{NAME}}!'),
    }));

    cleanup.push(api.registerPage({
      id: '{{SLUG}}-page',
      title: '{{NAME}}',
      icon: 'puzzle',
      html: '<div class="plugin-card"><h2>{{NAME}}</h2><p>Отдельная вкладка плагина в боковом меню.</p></div>',
    }));

    cleanup.push(api.on('page', (payload) => {
      api.log('Переход на страницу: ' + (payload && payload.page));
    }));
  },

  deactivate() {
    for (const off of cleanup) off();
    cleanup = [];
  },
};
`,
    'styles.css': `.chald-plugin-{{SLUG}} {
  --plugin-accent: #6ee7ff;
}
`,
  },
};

const RESOURCEPACK: StudioTemplate = {
  id: 'resourcepack',
  icon: 'image',
  files: {
    'README.md': `# {{NAME}}

Ресурспак, созданный в Chald Studio. Сожми содержимое папки в ZIP и подключи в настройках Minecraft.
`,
    'pack.mcmeta': `{
  "pack": {
    "pack_format": 48,
    "description": "{{NAME}}"
  }
}
`,
    'assets/minecraft/lang/ru_ru.json': `{
  "studio.{{SLUG}}.hello": "Привет из {{NAME}}"
}
`,
  },
};

const BLANK: StudioTemplate = {
  id: 'blank',
  icon: 'folder',
  files: {
    'README.md': `# {{NAME}}

Пустой проект Chald Studio. Добавь файлы через кнопку «Новый файл».
`,
  },
};

export const STUDIO_TEMPLATES: StudioTemplate[] = [
  FABRIC,
  FORGE,
  NEOFORGE,
  QUILT,
  BUKKIT,
  VELOCITY,
  BUNGEE,
  LAUNCHER,
  RESOURCEPACK,
  BLANK,
];

export function studioTemplate(id: StudioTemplateId): StudioTemplate {
  return STUDIO_TEMPLATES.find((t) => t.id === id) ?? BLANK;
}

/** Expands template placeholders into a real project file map. */
export function studioFilesFromTemplate(id: StudioTemplateId, name: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [path, source] of Object.entries(studioTemplate(id).files)) {
    const renderedPath = render(path, name, true).replace(/\\/g, '/');
    out[renderedPath] = render(source, name);
  }
  return out;
}

/** Very small sanity check shown in the Studio output panel; not a compiler. */
export function studioCheck(project: StudioProject): string[] {
  const issues: string[] = [];
  const paths = Object.keys(project.files);
  const tpl = studioTemplate(project.template);

  for (const required of Object.keys(tpl.files)) {
    const expected = render(required, project.name, true).replace(/\\/g, '/');
    if (!paths.includes(expected)) issues.push('Отсутствует файл шаблона: ' + expected);
  }

  for (const [path, content] of Object.entries(project.files)) {
    if (content.trim() === '') issues.push('Пустой файл: ' + path);
    if (path.endsWith('.java')) {
      const cls = path.split('/').pop()?.replace(/\.java$/, '') ?? '';
      if (cls && !content.includes('class ' + cls)) {
        issues.push('В ' + path + ' нет объявления class ' + cls);
      }
    }
    if (path.endsWith('.json')) {
      try {
        JSON.parse(content);
      } catch (e) {
        issues.push('Ошибка JSON в ' + path + ': ' + (e instanceof Error ? e.message : String(e)));
      }
    }
  }
  return issues;
}

// ── Build support ──────────────────────────────────────────────────────────────

export type StudioBuildMode = 'compile' | 'package';

export interface StudioBuildRequest {
  id: string;
  name: string;
  template: StudioTemplateId;
  files: Record<string, string>;
  mode: StudioBuildMode;
}

export interface StudioBuildResult {
  ok: boolean;
  output: string[];
  artifact: string | null;
  durationMs: number;
}

export function studioIsJavaTemplate(id: StudioTemplateId): boolean {
  return id === 'fabric'
    || id === 'forge'
    || id === 'neoforge'
    || id === 'quilt'
    || id === 'bukkit'
    || id === 'velocity'
    || id === 'bungee';
}

export interface StudioDependency {
  /** File name in the shared dependency cache. */
  file: string;
  /** Official Maven repository that hosts the real API jar. */
  url: string;
  /** Short description shown in the Studio build log. */
  label: string;
}

const MAVEN_CENTRAL = 'https://repo1.maven.org/maven2';
const PAPER_MAVEN = 'https://repo.papermc.io/repository/maven-public';

/**
 * Real compile-time APIs. Every jar is downloaded once into <dataDir>/studio/deps and reused.
 * No hand-written Java stubs are injected into the project any more.
 */
export function studioDependencies(id: StudioTemplateId): StudioDependency[] {
  const slf4j: StudioDependency = {
    file: 'slf4j-api-2.0.17.jar',
    url: `${MAVEN_CENTRAL}/org/slf4j/slf4j-api/2.0.17/slf4j-api-2.0.17.jar`,
    label: 'SLF4J API',
  };
  const log4j: StudioDependency = {
    file: 'log4j-api-2.23.1.jar',
    url: `${MAVEN_CENTRAL}/org/apache/logging/log4j/log4j-api/2.23.1/log4j-api-2.23.1.jar`,
    label: 'Log4j API',
  };
  switch (id) {
    case 'fabric':
      return [
        { file: 'fabric-loader-0.20.1.jar', url: 'https://maven.fabricmc.net/net/fabricmc/fabric-loader/0.20.1/fabric-loader-0.20.1.jar', label: 'Fabric Loader API' },
        slf4j,
      ];
    case 'quilt':
      return [
        { file: 'quilt-loader-0.30.2.jar', url: 'https://maven.quiltmc.org/repository/release/org/quiltmc/quilt-loader/0.30.2/quilt-loader-0.30.2.jar', label: 'Quilt Loader API' },
        slf4j,
      ];
    case 'forge':
      return [
        { file: 'forge-1.21.1-52.0.29-universal.jar', url: 'https://maven.minecraftforge.net/net/minecraftforge/forge/1.21.1-52.0.29/forge-1.21.1-52.0.29-universal.jar', label: 'Forge API' },
        // Official FML jar that really contains net.minecraftforge.fml.common.Mod.
        { file: 'javafmllanguage-1.20.1-47.1.7.jar', url: 'https://maven.neoforged.net/releases/net/neoforged/javafmllanguage/1.20.1-47.1.7/javafmllanguage-1.20.1-47.1.7.jar', label: 'Forge FML annotations' },
        log4j,
      ];
    case 'neoforge':
      return [
        { file: 'neoforge-21.1.194-universal.jar', url: 'https://maven.neoforged.net/releases/net/neoforged/neoforge/21.1.194/neoforge-21.1.194-universal.jar', label: 'NeoForge API' },
        log4j,
      ];
    case 'bukkit':
      return [
        { file: 'paper-api-1.21.1-R0.1.jar', url: `${PAPER_MAVEN}/io/papermc/paper/paper-api/1.21.1-R0.1-SNAPSHOT/paper-api-1.21.1-R0.1-20250328.161643-128.jar`, label: 'Paper API' },
      ];
    case 'velocity':
      return [
        // 4.x requires Java 25; 3.4.0 is the newest release built for Java 17 (the launcher's javac target).
        { file: 'velocity-api-3.4.0.jar', url: `${PAPER_MAVEN}/com/velocitypowered/velocity-api/3.4.0/velocity-api-3.4.0.jar`, label: 'Velocity API' },
      ];
    case 'bungee':
      return [
        { file: 'bungeecord-api-1.21-R0.4.jar', url: `${PAPER_MAVEN}/net/md-5/bungeecord-api/1.21-R0.4/bungeecord-api-1.21-R0.4.jar`, label: 'BungeeCord API' },
      ];
    default:
      return [];
  }
}

/**
 * NeoForge publishes @Mod only inside its NeoGradle userdev output, not in a plain Maven jar.
 * This tiny annotation keeps Studio's plain-javac build honest: all other APIs come from real jars.
 */
export function studioCompatSources(id: StudioTemplateId): Record<string, string> {
  if (id !== 'neoforge') return {};
  return {
    'net/neoforged/fml/common/Mod.java': `package net.neoforged.fml.common;
import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;
@Retention(RetentionPolicy.RUNTIME)
@Target(ElementType.TYPE)
public @interface Mod {
  String value();
}
`,
  };
}

/** File map sent to the backend. Dependencies are resolved on the backend, not injected here. */
export function studioBuildFiles(project: StudioProject): Record<string, string> {
  return { ...project.files };
}
