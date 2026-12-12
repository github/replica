import { Button } from "@primer/react"
import { Heading, Stack, Text } from "@primer/react-brand"
import type { Meta, StoryObj } from "@storybook/react-vite"
import type { ReactNode } from "react"

import { HubDataTable } from "@/components/hub-data-table"
import { PrimerScope } from "@/components/primer-scope"
import {
  HubAreaChart,
  HubBarChart,
  HubDashboardGrid,
  HubDashboardGridItem,
  HubDonutChart,
  HubGauge,
  HubKpiTile,
  HubLineChart,
  HubProgressMeter,
  HubStackedBarChart,
} from "@/components/hub-data-viz"
import { errorColumns, flowColumns, flowErrors, flowRuns } from "@/storybook/fixtures/data-table"
import {
  activeReviewers,
  buildMinutesStacked,
  buildOutcomes,
  buildTriggers,
  launchChecklist,
  medianBuildMinutes,
  reviewsByPrototype,
  topPrototypes,
  weeklyBuilds,
  weeklyReviews,
  weeklySuccessRate,
} from "@/storybook/fixtures/data-viz"

const minutes = { style: "unit", unit: "minute", maximumFractionDigits: 1 } as const

interface DashboardArgs {
  loading: boolean
}

const meta = {
  title: "Hub/Design/Dashboards",
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "Example dashboards built from the data visualization components. Copy a layout and replace the sample data.",
      },
    },
  },
  args: { loading: false },
  argTypes: { loading: { control: "boolean" } },
} satisfies Meta<DashboardArgs>

export default meta
type Story = StoryObj<DashboardArgs>

function DashboardPage({
  title,
  description,
  children,
}: {
  title: string
  description: string
  children: ReactNode
}) {
  return (
    <main style={{ padding: "var(--hub-space-24) var(--hub-space-16)", maxWidth: "80rem" }}>
      <Stack gap="normal" padding="none">
        <Stack gap="condensed" padding="none">
          <Heading as="h1" size="5">
            {title}
          </Heading>
          <Text as="p" variant="muted" size="200">
            {description}
          </Text>
        </Stack>
        {children}
      </Stack>
    </main>
  )
}

export const OperationsHealth: Story = {
  render: ({ loading }) => (
    <DashboardPage
      title="Operations health"
      description="github/prototype · Builds over the last 8 weeks"
    >
      <HubDashboardGrid>
        <HubDashboardGridItem span={4}>
          <HubKpiTile
            headingLevel={2}
            label="Builds this week"
            value={60}
            loading={loading}
            change={{ value: 3, comparison: "vs last week" }}
            trend={{ values: weeklyBuilds, label: "Builds per week, last 8 weeks" }}
          />
        </HubDashboardGridItem>
        <HubDashboardGridItem span={4}>
          <HubKpiTile
            headingLevel={2}
            label="Success rate"
            value={0.92}
            valueFormat={{ style: "percent" }}
            loading={loading}
            change={{
              value: 6,
              comparison: "points vs last week",
              valueFormat: { maximumFractionDigits: 0 },
            }}
            trend={{
              values: weeklySuccessRate,
              label: "Success rate, last 8 weeks",
              hue: "green",
            }}
          />
        </HubDashboardGridItem>
        <HubDashboardGridItem span={4}>
          <HubKpiTile
            headingLevel={2}
            label="Median build time"
            value={4.4}
            valueFormat={minutes}
            loading={loading}
            change={{ value: -0.5, comparison: "vs last week", goodDirection: "down" }}
            trend={{ values: medianBuildMinutes.series[0].values, label: "Median build time" }}
          />
        </HubDashboardGridItem>
        <HubDashboardGridItem span={8}>
          <HubLineChart
            title="Median build time"
            summary="Build time has stayed under the 5 minute target since Nov 10."
            headingLevel={2}
            categoryLabel="Week"
            yAxisLabel="Minutes"
            valueFormat={minutes}
            area
            loading={loading}
            {...medianBuildMinutes}
          />
        </HubDashboardGridItem>
        <HubDashboardGridItem span={4}>
          <HubDonutChart
            title="Builds by trigger"
            summary="Pushes start more than half of all builds."
            headingLevel={2}
            categoryLabel="Trigger"
            centerLabel="Builds"
            loading={loading}
            segments={buildTriggers}
          />
        </HubDashboardGridItem>
        <HubDashboardGridItem span={12}>
          <HubStackedBarChart
            title="Build outcomes per week"
            summary="Failed builds fell from 9 to 3 a week while total builds grew."
            headingLevel={2}
            categoryLabel="Week"
            yAxisLabel="Builds"
            loading={loading}
            {...buildOutcomes}
          />
        </HubDashboardGridItem>
      </HubDashboardGrid>
    </DashboardPage>
  ),
}

export const TeamAnalytics: Story = {
  render: ({ loading }) => (
    <DashboardPage
      title="Team analytics"
      description="github/prototype · Review activity over the last 8 weeks"
    >
      <HubDashboardGrid>
        <HubDashboardGridItem span={3}>
          <HubKpiTile
            headingLevel={2}
            label="Reviews this week"
            value={41}
            loading={loading}
            change={{ value: 6, comparison: "vs last week" }}
            trend={{ values: weeklyReviews, label: "Reviews per week, last 8 weeks" }}
          />
        </HubDashboardGridItem>
        <HubDashboardGridItem span={3}>
          <HubKpiTile
            headingLevel={2}
            label="Active reviewers"
            value={15}
            loading={loading}
            change={{ value: 3, comparison: "vs last week" }}
          />
        </HubDashboardGridItem>
        <HubDashboardGridItem span={3}>
          <HubKpiTile
            headingLevel={2}
            label="Median time to first review"
            value={5.5}
            valueFormat={{ style: "unit", unit: "hour", maximumFractionDigits: 1 }}
            loading={loading}
            change={{ value: 0, comparison: "vs last week", goodDirection: "down" }}
          />
        </HubDashboardGridItem>
        <HubDashboardGridItem span={3}>
          <HubKpiTile
            headingLevel={2}
            label="Open threads"
            value={12}
            loading={loading}
            change={{ value: 4, comparison: "vs last week", goodDirection: "down" }}
          />
        </HubDashboardGridItem>
        <HubDashboardGridItem span={6}>
          <HubBarChart
            title="Review activity by prototype"
            summary="Checkout flow has the most comments; Settings redesign has the most approvals."
            headingLevel={2}
            categoryLabel="Prototype"
            yAxisLabel="Count"
            loading={loading}
            {...reviewsByPrototype}
          />
        </HubDashboardGridItem>
        <HubDashboardGridItem span={6}>
          <HubLineChart
            title="People taking part"
            summary="Both reviewers and commenters nearly doubled since October."
            headingLevel={2}
            categoryLabel="Week"
            yAxisLabel="People"
            loading={loading}
            {...activeReviewers}
          />
        </HubDashboardGridItem>
        <HubDashboardGridItem span={12}>
          <section className="hub-data-viz hub-chart" aria-labelledby="top-prototypes-heading">
            <Heading as="h2" size="6" id="top-prototypes-heading" className="hub-chart__title">
              Most viewed prototypes
            </Heading>
            <div
              className="hub-chart__table-wrap"
              role="region"
              aria-label="Most viewed prototypes table"
              tabIndex={0}
            >
              <table className="hub-chart__table">
                <thead>
                  <tr>
                    <th scope="col">Prototype</th>
                    <th scope="col" style={{ textAlign: "start" }}>
                      Owner
                    </th>
                    <th scope="col">Views</th>
                    <th scope="col">Comments</th>
                    <th scope="col" style={{ textAlign: "start" }}>
                      Status
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {topPrototypes.map((row) => (
                    <tr key={row.name}>
                      <th scope="row">{row.name}</th>
                      <td style={{ textAlign: "start" }}>{row.owner}</td>
                      <td>{new Intl.NumberFormat().format(row.views)}</td>
                      <td>{row.comments}</td>
                      <td style={{ textAlign: "start" }}>{row.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </HubDashboardGridItem>
      </HubDashboardGrid>
    </DashboardPage>
  ),
}

export const LaunchReadiness: Story = {
  render: ({ loading }) => (
    <DashboardPage
      title="Launch readiness"
      description="github/prototype · Checkout flow, planned for Dec 15"
    >
      <HubDashboardGrid>
        <HubDashboardGridItem span={6}>
          <section className="hub-data-viz hub-chart" aria-labelledby="checklist-heading">
            <Heading as="h2" size="6" id="checklist-heading" className="hub-chart__title">
              Launch checklist
            </Heading>
            <Stack gap="normal" padding="none">
              {launchChecklist.map((item) => (
                <HubProgressMeter key={item.label} loading={loading} {...item} />
              ))}
            </Stack>
          </section>
        </HubDashboardGridItem>
        <HubDashboardGridItem span={6}>
          <HubDonutChart
            title="Open review threads by area"
            summary="Payment screens hold half of the remaining threads."
            headingLevel={2}
            categoryLabel="Area"
            centerLabel="Threads"
            loading={loading}
            segments={[
              { label: "Payment", value: 6 },
              { label: "Address form", value: 3 },
              { label: "Confirmation", value: 2 },
              { label: "Other", value: 1, hue: "gray" },
            ]}
          />
        </HubDashboardGridItem>
      </HubDashboardGrid>
    </DashboardPage>
  ),
}

/** Charts and data tables together: the tables use Primer React, so the page sits in PrimerScope. */
export const FlowOperations: Story = {
  render: ({ loading }) => (
    <PrimerScope>
      <DashboardPage
        title="Flow operations"
        description="github/prototype · Flows, outcomes, and errors over the last 8 weeks"
      >
        <HubDashboardGrid>
          <HubDashboardGridItem span={3}>
            <HubKpiTile
              headingLevel={2}
              label="Runs this week"
              value={501}
              loading={loading}
              change={{ value: 38, comparison: "vs last week" }}
              trend={{ values: weeklyBuilds, label: "Runs per week, last 8 weeks" }}
            />
          </HubDashboardGridItem>
          <HubDashboardGridItem span={3}>
            <HubKpiTile
              headingLevel={2}
              label="Failed runs"
              value={26}
              loading={loading}
              change={{ value: -9, comparison: "vs last week", goodDirection: "down" }}
            />
          </HubDashboardGridItem>
          <HubDashboardGridItem span={3}>
            <HubKpiTile
              headingLevel={2}
              label="Open errors"
              value={flowErrors.length}
              loading={loading}
              change={{ value: 1, comparison: "vs last week", goodDirection: "down" }}
            />
          </HubDashboardGridItem>
          <HubDashboardGridItem span={3}>
            <HubGauge
              headingLevel={2}
              label="Success rate"
              description="Last 7 days"
              value={0.92}
              max={1}
              target={0.95}
              valueFormat={{ style: "percent" }}
              hue="green"
              loading={loading}
            />
          </HubDashboardGridItem>
          <HubDashboardGridItem span={4}>
            <HubDonutChart
              title="Runs by trigger"
              summary="Pushes start more than half of all runs."
              headingLevel={2}
              categoryLabel="Trigger"
              centerLabel="Runs"
              loading={loading}
              segments={buildTriggers}
            />
          </HubDashboardGridItem>
          <HubDashboardGridItem span={8}>
            <HubStackedBarChart
              title="Run outcomes per week"
              summary="Failed runs fell from 9 to 3 a week while total runs grew."
              headingLevel={2}
              categoryLabel="Week"
              yAxisLabel="Runs"
              loading={loading}
              {...buildOutcomes}
            />
          </HubDashboardGridItem>
          <HubDashboardGridItem span={12}>
            <HubAreaChart
              title="Build minutes by environment"
              summary="Preview builds use most minutes, and their share keeps growing."
              headingLevel={2}
              categoryLabel="Week"
              yAxisLabel="Minutes"
              stacked
              loading={loading}
              {...buildMinutesStacked}
            />
          </HubDashboardGridItem>
          <HubDashboardGridItem span={12}>
            <div className="hub-data-viz hub-chart">
              <HubDataTable
                title="Flows"
                description="Every flow that ran this week. Select flows to run or cancel them together."
                headingLevel={2}
                columns={flowColumns}
                rows={flowRuns}
                getRowId={(row) => row.id}
                searchable
                selectable
                pageSize={5}
                loading={loading}
                defaultSort={{ columnId: "runs", direction: "descending" }}
                actions={<Button>Export</Button>}
                batchActions={({ clearSelection }) => (
                  <Button onClick={clearSelection}>Run again</Button>
                )}
                renderExpandedRow={(row) =>
                  `${row.steps.length} ${row.steps.length === 1 ? "step" : "steps"}: ${row.steps
                    .map((step) => `${step.name} (${step.status.toLowerCase()})`)
                    .join(", ")}`
                }
              />
            </div>
          </HubDashboardGridItem>
          <HubDashboardGridItem span={12}>
            <div className="hub-data-viz hub-chart">
              <HubDataTable
                title="Errors"
                description="Errors grouped by code, most severe first."
                headingLevel={2}
                columns={errorColumns}
                rows={flowErrors}
                getRowId={(row) => row.id}
                size="compact"
                zebra
                loading={loading}
                defaultSort={{ columnId: "severity", direction: "ascending" }}
              />
            </div>
          </HubDashboardGridItem>
        </HubDashboardGrid>
      </DashboardPage>
    </PrimerScope>
  ),
}

export const Loading: Story = {
  ...OperationsHealth,
  args: { loading: true },
}
