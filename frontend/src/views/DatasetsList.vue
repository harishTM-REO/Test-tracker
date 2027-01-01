<template>
  <div class="datasets-list">
    <div class="header">
      <div class="header-content">
        <div class="header-text">
          <h1>Saved Datasets</h1>
          <p class="subtitle">All uploaded datasets with domains and company information</p>
        </div>
        <router-link to="/address-ingestion" class="upload-btn">
          📤 Upload New Dataset
        </router-link>
      </div>
    </div>

    <div v-if="loading" class="loading">
      <p>Loading datasets...</p>
    </div>

    <div v-else-if="error" class="error">
      <p>Error: {{ error }}</p>
      <button @click="fetchDatasets" class="retry-btn">Retry</button>
    </div>

    <div v-else-if="datasets.length === 0" class="no-datasets">
      <p>No datasets found. <router-link to="/address-ingestion">Upload your first dataset</router-link></p>
    </div>

    <div v-else class="datasets-container">
      <div class="stats-summary">
        <div class="stat-card">
          <span class="stat-number">{{ datasets.length }}</span>
          <span class="stat-label">Total Datasets</span>
        </div>
        <div class="stat-card">
          <span class="stat-number">{{ totalCompanies }}</span>
          <span class="stat-label">Total Companies</span>
        </div>
        <div class="stat-card">
          <span class="stat-number">{{ totalRows }}</span>
          <span class="stat-label">Total Records</span>
        </div>
      </div>

      <div class="datasets-grid">
        <div 
          v-for="dataset in datasets" 
          :key="dataset._id" 
          class="dataset-card" 
          @click="viewDataset(dataset._id)"
        >
          <div class="dataset-header">
            <v-row>
            <h3>{{ dataset.name }}</h3>
              <v-chip color="blue" variant="outlined" size="small" class="file-chip">
                {{ dataset.toolType }}
              </v-chip>
            </v-row>
            <div class="dataset-meta">
              <span class="dataset-filename">📄 {{ dataset.originalFileName }}</span>
              <span class="dataset-version">{{ dataset.version }}</span>
              <div class="scraping-status">
                <span :class="['status-badge', getDatasetStatusClass(dataset)]">
                  {{ getDatasetStatusText(dataset) }}
                </span>
              </div>
            </div>
          </div>
          
          <div class="dataset-stats">
            <div class="stat-row">
              <span class="stat-label">Total Records:</span>
              <span class="stat-value">{{ dataset.totalRows || 0 }}</span>
            </div>
            
            <div class="stat-row">
              <span class="stat-label">Companies:</span>
              <span class="stat-value">{{ dataset.companies ? dataset.companies.length : (dataset.companyCount || dataset.totalRows || 0) }}</span>
            </div>
            
            <div v-if="dataset.scrapingStatus === 'in_progress' || dataset.scrapingStatus === 'pending'" class="stat-row">
              <span class="stat-label">Companies Scraped:</span>
              <span class="stat-value">{{ dataset.scrapingStats?.processedCompanies !== undefined ? dataset.scrapingStats.processedCompanies : (dataset.scrapingStats?.processedUrls || 0) }} / {{ dataset.companies ? dataset.companies.length : (dataset.companyCount || dataset.totalRows || 0) }}</span>
            </div>
            
            <div v-if="dataset.scrapingStatus === 'completed' && dataset.scrapingStats && !isValidationDataset(dataset)" class="stat-row">
              <span class="stat-label">{{ getDetectionStat(dataset).label }}:</span>
              <span
                class="stat-value optimizely"
                :title="getDetectionStat(dataset).value === null ? 'Not recorded for this dataset - re-scrape to get this count' : ''"
              >{{ getDetectionStat(dataset).value === null ? '—' : getDetectionStat(dataset).value }}</span>
            </div>
            <div 
              v-if="isValidationDataset(dataset) && getValidationSummary(dataset)" 
              class="stat-row validation-summary"
            >
              <span class="stat-label">Positive URLs:</span>
              <span class="stat-value">
                {{ getValidationSummary(dataset).positiveCount }}
                <span class="stat-subtext">
                  Detection rate: {{ formatDetectionRate(getValidationSummary(dataset).detectionRate) }}
                </span>
              </span>
            </div>
            
            <div class="stat-row">
              <span class="stat-label">File Type:</span>
              <span class="stat-value">{{ dataset.fileType }}</span>
            </div>
          </div>
          
          <div class="dataset-dates">
            <div class="date-info">
              <span class="date-label">Uploaded:</span>
              <span class="date-value">{{ formatDate(dataset.createdAt) }}</span>
            </div>
            <div v-if="getScrapingDuration(dataset)" class="date-info">
              <span class="date-label">{{ dataset.scrapingStatus === 'in_progress' ? 'Running for:' : 'Time taken:' }}</span>
              <span class="date-value">{{ getScrapingDuration(dataset) }}</span>
            </div>
            <div v-if="dataset.description" class="dataset-description">
              {{ dataset.description }}
            </div>
          </div>
          
          <div class="dataset-actions">
            <button @click.stop="viewDataset(dataset._id)" class="action-btn details-btn">
              View Domains
            </button>
            <button @click.stop="deleteDataset(dataset._id)" class="action-btn delete-btn">
              Delete
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script>
export default {
  name: 'DatasetsList',
  data() {
    return {
      datasets: [],
      loading: false,
      error: null,
      refreshInterval: null,
      apiBaseUrl: import.meta.env.VITE_APP_TITLE_BACKEND_URL,
      // Tracks the last known scrapingStatus per dataset id so we can detect
      // an in_progress -> completed transition and fire a browser notification
      scrapingStatusById: {},
    }
  },
  
  computed: {
    totalRows() {
      return this.datasets.reduce((sum, dataset) => sum + (dataset.totalRows || 0), 0)
    },
    totalCompanies() {
      return this.datasets.reduce((sum, dataset) => sum + (dataset.companies ? dataset.companies.length : 0), 0)
    }
  },
  
  created() {
    this.requestNotificationPermission()
    this.fetchDatasets()
    this.startAutoRefresh()
  },

  beforeUnmount() {
    this.stopAutoRefresh()
  },
  
  methods: {
    async fetchDatasets() {
      this.loading = true
      this.error = null

      try {
        const response = await fetch(`${this.apiBaseUrl}/api/datasets?limit=10`)
        const data = await response.json()

        if (data.success) {
          this.checkForCompletedScrapingJobs(data.data)
          this.datasets = data.data
          // Check if we need to start/stop auto-refresh based on current job status
          this.startAutoRefresh()
        } else {
          this.error = data.message || 'Failed to fetch datasets'
        }
      } catch (err) {
        this.error = 'Network error: ' + err.message
      } finally {
        this.loading = false
      }
    },
    
    viewDataset(datasetId) {
      this.$router.push(`/dataset/${datasetId}`)
    },
    
    async deleteDataset(datasetId) {
      if (!confirm('Are you sure you want to delete this dataset? This will also stop any running scraping jobs associated with it.')) {
        return;
      }
      
      try {
        const response = await fetch(`${this.apiBaseUrl}/api/datasets/${datasetId}`, {
          method: 'DELETE',
        });
        
        const data = await response.json();
        if (data.success) {
          // Remove from local list
          this.datasets = this.datasets.filter(d => d._id !== datasetId);
        } else {
          alert(`Failed to delete dataset: ${data.message}`);
        }
      } catch (err) {
        console.error('Error deleting dataset:', err);
        alert('Network error while deleting dataset.');
      }
    },
    
    formatDate(dateString) {
      if (!dateString) return 'Unknown'
      const date = new Date(dateString)
      return date.toLocaleDateString() + ' ' + date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    },

    // Scrape duration as e.g. "3hrs20m". Finished scrapes use start -> completed time;
    // a running scrape shows time so far. Returns null when there is nothing to show.
    getScrapingDuration(dataset) {
      if (!dataset.scrapingStartedAt) return null
      const status = dataset.scrapingStatus
      let end
      if (status === 'in_progress') {
        end = Date.now()
      } else if ((status === 'completed' || status === 'failed') && dataset.scrapingCompletedAt) {
        end = new Date(dataset.scrapingCompletedAt).getTime()
      } else {
        return null
      }
      const ms = end - new Date(dataset.scrapingStartedAt).getTime()
      if (!(ms >= 0)) return null
      const totalMinutes = Math.floor(ms / 60000)
      if (totalMinutes < 1) return '<1m'
      const hours = Math.floor(totalMinutes / 60)
      const minutes = totalMinutes % 60
      return hours > 0 ? `${hours}hrs${minutes}m` : `${minutes}m`
    },

    getScrapingStatusText(status) {
      const statusMap = {
        'not_started': 'Not Scraped',
        'pending': 'Scraping Queued',
        'in_progress': 'Scraping...',
        'completed': 'Scraped',
        'failed': 'Scraping Failed'
      }
      return statusMap[status] || 'Unknown'
    },

    getScrapingStatusClass(status) {
      const classMap = {
        'not_started': 'status-not-started',
        'pending': 'status-pending',
        'in_progress': 'status-in-progress',
        'completed': 'status-completed',
        'failed': 'status-failed'
      }
      return classMap[status] || 'status-unknown'
    },

    // Detection count for the tool this dataset was scraped for (the card used to always
    // say "Optimizely Sites"). value is null when the count wasn't recorded (older datasets).
    getDetectionStat(dataset) {
      const stats = dataset?.scrapingStats || {}
      const byTool = {
        'Optimizely': { label: 'Optimizely Sites', field: 'optimizelyDetected' },
        'Optimizely Edge': { label: 'Optimizely Sites', field: 'optimizelyDetected' },
        'AbTasty': { label: 'AB Tasty Sites', field: 'abTastyDetected' },
        'Adobe Target': { label: 'Adobe Target Sites', field: 'adobeTargetDetected' },
        'Adobe Target 1.0': { label: 'Adobe Target Sites', field: 'adobeTargetSitesDetected' },
        'Adobe Target 1.0 Revalidation': { label: 'Adobe Target Sites', field: 'adobeTargetSitesDetected' }
      }
      const entry = byTool[dataset?.toolType] || { label: `${dataset?.toolType || 'Tool'} Sites`, field: null }
      const raw = entry.field ? stats[entry.field] : undefined
      return { label: entry.label, value: typeof raw === 'number' ? raw : null }
    },

    isValidationDataset(dataset) {
      return ['Adobe Target Validation', 'Optimizely Validation', 'ABTasty Validation', 'Dynamic Yield Detection', 'VWO Detection'].includes(dataset?.toolType)
    },

    getValidationField(dataset) {
      const map = {
        'Adobe Target Validation': 'adobeTargetValidation',
        'Optimizely Validation': 'optimizelyValidation',
        'ABTasty Validation': 'abTastyValidation',
        'Dynamic Yield Detection': 'dynamicYieldValidation',
        'VWO Detection': 'vwoValidation'
      }
      const key = map[dataset?.toolType]
      return key ? dataset[key] : null
    },

    getValidationStatusText(status) {
      const statusMap = {
        'not_started': 'Not Validated',
        'pending': 'Validation Pending',
        'in_progress': 'Validating...',
        'completed': 'Validated',
        'failed': 'Validation Failed'
      }
      return statusMap[status] || 'Unknown'
    },

    getValidationStatusClass(status) {
      const classMap = {
        'not_started': 'status-not-started',
        'pending': 'status-pending',
        'in_progress': 'status-in-progress',
        'completed': 'status-completed',
        'failed': 'status-failed'
      }
      return classMap[status] || 'status-unknown'
    },

    getDatasetStatusText(dataset) {
      if (this.isValidationDataset(dataset)) {
        const validation = this.getValidationField(dataset)
        const status = validation?.status || 'not_started'
        return this.getValidationStatusText(status)
      }

      const scrapingStatus = dataset?.scrapingStatus || 'not_started'
      return this.getScrapingStatusText(scrapingStatus)
    },
    
    getDatasetStatusClass(dataset) {
      if (this.isValidationDataset(dataset)) {
        const validation = this.getValidationField(dataset)
        const status = validation?.status || 'not_started'
        return this.getValidationStatusClass(status)
      }

      const scrapingStatus = dataset?.scrapingStatus || 'not_started'
      return this.getScrapingStatusClass(scrapingStatus)
    },

    getValidationSummary(dataset) {
      const validation = this.getValidationField(dataset)
      return validation?.summary || null
    },

    formatDetectionRate(rate) {
      if (rate === null || rate === undefined || isNaN(rate)) {
        return '0%'
      }
      const value = Number(rate)
      return `${value % 1 === 0 ? value : value.toFixed(2)}%`
    },

    hasActiveDatasetJobs(datasets = this.datasets) {
      if (!Array.isArray(datasets)) {
        return false
      }
      return datasets.some(dataset => this.isDatasetActive(dataset))
    },

    isDatasetActive(dataset) {
      if (!dataset) {
        return false
      }

      if (this.isValidationDataset(dataset)) {
        const validation = this.getValidationField(dataset)
        const validationStatus = validation?.status
        const validationActive = ['pending', 'in_progress'].includes(validationStatus)
        return validationActive
      }

      const scrapingActive = ['pending', 'in_progress'].includes(dataset?.scrapingStatus)
      return scrapingActive
    },

    startAutoRefresh() {
      // Only start refresh if there are active scraping jobs
      const hasActiveScrapingJobs = this.hasActiveDatasetJobs()
      
      if (hasActiveScrapingJobs && !this.refreshInterval) {
        console.log('🔄 Starting auto-refresh for active scraping jobs')
        this.refreshInterval = setInterval(() => {
          this.fetchDatasets()
          
          // Check if we should stop refreshing after each fetch
          setTimeout(() => {
            const stillHasActiveJobs = this.hasActiveDatasetJobs()
            
            if (!stillHasActiveJobs) {
              console.log('✅ No more active jobs, stopping auto-refresh')
              this.stopAutoRefresh()
            }
          }, 1000) // Small delay to let fetchDatasets complete
        }, 60000) // 60 seconds
      } else if (!hasActiveScrapingJobs && this.refreshInterval) {
        // Stop refreshing if no active jobs
        console.log('⏹️ No active jobs found, stopping auto-refresh')
        this.stopAutoRefresh()
      }
    },

    stopAutoRefresh() {
      if (this.refreshInterval) {
        clearInterval(this.refreshInterval)
        this.refreshInterval = null
      }
    },

    requestNotificationPermission() {
      if (typeof Notification === 'undefined') {
        return
      }
      if (Notification.permission === 'default') {
        Notification.requestPermission().catch(err => {
          console.warn('Notification permission request failed:', err)
        })
      }
    },

    // Compares each dataset's freshly-fetched scrapingStatus against the last
    // known value and fires a browser notification for any in_progress -> completed
    // transition (i.e. a dataset's scraping just finished).
    checkForCompletedScrapingJobs(newDatasets) {
      if (!Array.isArray(newDatasets)) {
        return
      }

      newDatasets.forEach(dataset => {
        const previousStatus = this.scrapingStatusById[dataset._id]

        if (previousStatus === 'in_progress' && dataset.scrapingStatus === 'completed') {
          this.notifyScrapingCompleted(dataset)
        }

        this.scrapingStatusById[dataset._id] = dataset.scrapingStatus
      })
    },

    notifyScrapingCompleted(dataset) {
      if (typeof Notification === 'undefined' || Notification.permission !== 'granted') {
        return
      }

      try {
        const stats = dataset.scrapingStats || {}
        const totalUrls = stats.totalUrls || dataset.companies?.length || 0
        const body = stats.successfulScans !== undefined
          ? `"${dataset.name}" finished scraping — ${stats.successfulScans}/${totalUrls} sites scanned.`
          : `"${dataset.name}" finished scraping.`

        const notification = new Notification('Dataset scraping completed', {
          body,
          tag: `dataset-scraping-${dataset._id}`
        })

        notification.onclick = () => {
          window.focus()
          this.viewDataset(dataset._id)
          notification.close()
        }
      } catch (err) {
        console.warn('Failed to show scraping completion notification:', err)
      }
    }
  }
}
</script>

<style scoped>
.datasets-list {
  max-width: 1400px;
  margin: 0 auto;
  padding: 20px;
}

.header {
  margin-bottom: 30px;
}

.header-content {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.header-text h1 {
  font-size: 2.5rem;
  color: #333;
  margin-bottom: 10px;
}

.subtitle {
  color: #666;
  font-size: 1.1rem;
}

.upload-btn {
  background: #27ae60;
  color: white;
  text-decoration: none;
  padding: 12px 20px;
  border-radius: 8px;
  font-weight: 500;
  font-size: 1rem;
  transition: all 0.2s ease;
  display: flex;
  align-items: center;
  gap: 8px;
  box-shadow: 0 2px 4px rgba(0,0,0,0.1);
}

.upload-btn:hover {
  background: #219a52;
  transform: translateY(-1px);
  box-shadow: 0 4px 8px rgba(0,0,0,0.15);
}

.loading, .error, .no-datasets {
  text-align: center;
  padding: 40px;
  color: #666;
}

.error {
  color: #e74c3c;
}

.retry-btn {
  background: #3498db;
  color: white;
  border: none;
  padding: 10px 20px;
  border-radius: 5px;
  cursor: pointer;
  margin-top: 10px;
}

.retry-btn:hover {
  background: #2980b9;
}

.stats-summary {
  display: flex;
  gap: 20px;
  margin-bottom: 30px;
  justify-content: center;
}

.stat-card {
  background: #f8f9fa;
  padding: 20px;
  border-radius: 12px;
  text-align: center;
  min-width: 150px;
  box-shadow: 0 2px 4px rgba(0,0,0,0.1);
}

.stat-card .stat-number {
  display: block;
  font-size: 2rem;
  font-weight: bold;
  color: #2c3e50;
  margin-bottom: 5px;
}

.stat-card .stat-label {
  color: #666;
  font-size: 0.9rem;
}

.datasets-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(400px, 1fr));
  gap: 25px;
}

.dataset-card {
  background: white;
  border: 1px solid #eee;
  border-radius: 12px;
  padding: 25px;
  cursor: pointer;
  transition: all 0.2s ease;
  box-shadow: 0 4px 6px rgba(0,0,0,0.1);
}

.dataset-card:hover {
  box-shadow: 0 8px 15px rgba(0,0,0,0.15);
  transform: translateY(-2px);
}

.dataset-header {
  margin-bottom: 20px;
  border-bottom: 1px solid #f1f3f4;
  padding-bottom: 15px;
}
.dataset-header > .v-row {
  margin-bottom: 10px;
  justify-content: space-between;
  align-items: center;
}

.dataset-header h3 {
  margin: 0 0 10px 0;
  color: #2c3e50;
  font-size: 1.3rem;
}

.dataset-meta {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.dataset-filename {
  color: #27ae60;
  font-size: 0.9rem;
  font-weight: 500;
  background: #e8f5e8;
  padding: 4px 8px;
  border-radius: 4px;
  display: inline-block;
  word-break: break-all;
}

.dataset-version {
  font-family: monospace;
  background: #e3f2fd;
  color: #1976d2;
  padding: 4px 8px;
  border-radius: 4px;
  font-size: 0.8rem;
  font-weight: 500;
  align-self: flex-start;
}

.dataset-stats {
  margin-bottom: 20px;
}

.stat-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 10px;
  padding: 8px 0;
}

.stat-row .stat-label {
  color: #666;
  font-size: 0.9rem;
}

.stat-row .stat-value {
  font-weight: bold;
  color: #2c3e50;
}

.stat-row .stat-value.optimizely {
  color: #27ae60;
  font-size: 1.05rem;
}

.stat-row .stat-value.experiments {
  color: #27ae60;
  font-size: 1.1rem;
}

.stat-subtext {
  display: block;
  font-size: 0.8rem;
  color: #7f8c8d;
  margin-top: 4px;
}

.validation-summary .stat-value {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
}

.success-rate, .optimizely-rate {
  color: #27ae60;
  font-size: 0.85rem;
  margin-left: 5px;
}

.dataset-dates {
  margin-bottom: 20px;
  padding-top: 15px;
  border-top: 1px solid #f1f3f4;
}

.date-info {
  display: flex;
  justify-content: space-between;
  margin-bottom: 8px;
}

.date-label {
  color: #666;
  font-size: 0.85rem;
}

.date-value {
  color: #333;
  font-size: 0.85rem;
  font-weight: 500;
}

.dataset-description {
  margin-top: 10px;
  padding: 8px;
  background: #f8f9fa;
  border-radius: 4px;
  font-size: 0.8rem;
  color: #666;
  font-style: italic;
  line-height: 1.3;
}

.scraping-status {
  margin-top: 8px;
}

.status-badge {
  font-size: 0.75rem;
  font-weight: 600;
  padding: 3px 8px;
  border-radius: 12px;
  text-transform: uppercase;
  letter-spacing: 0.5px;
}

.status-not-started {
  background: #f8f9fa;
  color: #6c757d;
  border: 1px solid #dee2e6;
}

.status-pending {
  background: #fff3cd;
  color: #856404;
  border: 1px solid #ffeaa7;
}

.status-in-progress {
  background: #d1ecf1;
  color: #0c5460;
  border: 1px solid #bee5eb;
  animation: pulse 2s infinite;
}

.status-completed {
  background: #d4edda;
  color: #155724;
  border: 1px solid #c3e6cb;
}

.status-failed {
  background: #f8d7da;
  color: #721c24;
  border: 1px solid #f5c6cb;
}

.status-unknown {
  background: #e2e3e5;
  color: #495057;
  border: 1px solid #ced4da;
}

@keyframes pulse {
  0% {
    opacity: 1;
  }
  50% {
    opacity: 0.6;
  }
  100% {
    opacity: 1;
  }
}

.dataset-actions {
  display: flex;
  gap: 10px;
}

.action-btn {
  flex: 1;
  padding: 10px 15px;
  border: none;
  border-radius: 6px;
  cursor: pointer;
  font-size: 0.9rem;
  font-weight: 500;
  transition: all 0.2s ease;
}

.changes-btn {
  background: #f39c12;
  color: white;
}

.changes-btn:hover {
  background: #e67e22;
}

.details-btn {
  background: #3498db;
  color: white;
}

.details-btn:hover {
  background: #2980b9;
}

.delete-btn {
  background: #e74c3c;
  color: white;
}

.delete-btn:hover {
  background: #c0392b;
}

@media (max-width: 768px) {
  .datasets-grid {
    grid-template-columns: 1fr;
  }
  
  .stats-summary {
    flex-direction: column;
    align-items: center;
  }
  
  .stat-card {
    min-width: 120px;
  }
  
  .dataset-actions {
    flex-direction: column;
  }
  
  .header-content {
    flex-direction: column;
    gap: 20px;
    align-items: flex-start;
  }
  
  .upload-btn {
    align-self: center;
  }
}
</style>