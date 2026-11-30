require "test_helper"
require "timeout"

class NotificationDeliveryTest < ActiveSupport::TestCase
  include ActiveJob::TestHelper

  class RecordingProvider
    attr_reader :deliveries
    attr_accessor :failure, :on_delivery

    def initialize
      @deliveries = []
    end

    def key = "test-notifications"
    def label = "Team notifications"
    def eligible?(recipient:) = true

    def deliver!(recipient:, messages:, preferences_url:)
      on_delivery&.call
      raise failure if failure

      deliveries << { recipient:, messages:, preferences_url: }
    end
  end

  teardown do
    NotificationDelivery.provider = nil
  end

  test "without a provider new activity stays in Inbox and enabling a provider never scans history" do
    NotificationDelivery.provider = nil
    build = builds.create_successful(prototype: prototypes.create(author: users.create))
    actor = users.create(github_id: 1002, login: "mona")

    assert_difference "Notification.count", 1 do
      assert_no_difference "NotificationDelivery.count" do
        create_comment(build, actor:)
      end
    end
    provider = RecordingProvider.new
    NotificationDelivery.provider = provider
    NotificationDelivery.recover!
    assert_empty NotificationDelivery.all
    assert_empty provider.deliveries

    create_comment(build, actor:)
    assert_equal 2, Notification.count
    assert_equal [ Notification.last.id ], NotificationDelivery.pluck(:notification_id)
  end

  test "delivery persistence failures roll back the source activity and Inbox notification" do
    configure
    failure = -> { raise ActiveRecord::RecordInvalid, self }
    NotificationDelivery.set_callback(:create, :after, failure)
    begin
      assert_no_difference [ "ReviewComment.count", "Notification.count", "NotificationDelivery.count" ] do
        assert_raises(ActiveRecord::RecordInvalid) { create_comment(@build, actor: @actor) }
      end
    ensure
      NotificationDelivery.skip_callback(:create, :after, failure)
    end
  end

  test "an adapter configuration failure preserves review activity and records only a sanitized failed delivery" do
    configure
    failure = NotificationDelivery::Failure.new(code: "authentication_failed", retryable: false)
    failure.define_singleton_method(:message) { "secret-token https://internal.example.test/hooks/private" }
    @provider.define_singleton_method(:key) { raise failure }

    comment = nil
    assert_difference [ "ReviewComment.count", "Notification.count", "NotificationDelivery.count" ], 1 do
      comment = create_comment(@build, actor: @actor)
    end

    assert_equal "Useful feedback", comment.reload.body
    delivery = NotificationDelivery.sole
    assert_equal comment, delivery.notification.review_comment
    assert_equal "failed", delivery.state
    assert_equal "unavailable", delivery.provider_key
    assert_equal "authentication_failed", delivery.failure_code
    assert_not_includes delivery.to_json, "secret-token"
    assert_not_includes delivery.to_json, "internal.example.test"
    assert_empty @provider.deliveries
  end

  test "changing adapter destinations cancels old pending and retryable activity instead of forwarding its backlog" do
    configure
    2.times { create_comment(@build, actor: @actor) }
    NotificationDelivery.last.update!(state: "retryable")
    old_ids = NotificationDelivery.ids
    @provider.define_singleton_method(:key) { "replacement-notifications" }

    NotificationDelivery.recover!
    assert_equal [ "canceled" ], NotificationDelivery.where(id: old_ids).distinct.pluck(:state)
    create_comment(@build, actor: @actor)
    delivery = NotificationDelivery.order(:id).last
    travel_to delivery.due_at + 1.second do
      NotificationDelivery.recover!
      perform_enqueued_jobs
    end

    assert_equal [ delivery.notification_id ], @provider.deliveries.sole.fetch(:messages).map { _1.fetch(:id) }
    assert_equal 3, Notification.count
    assert_equal [ "canceled" ], NotificationDelivery.where(id: old_ids).distinct.pluck(:state)
  end

  test "a transient recovery key failure delays the original destination without exposing its error" do
    configure
    create_comment(@build, actor: @actor)
    delivery = NotificationDelivery.sole
    failure = NotificationDelivery::Failure.new(code: "service_unavailable", retryable: true)
    failure.define_singleton_method(:message) { "secret-token https://internal.example.test/hooks/private" }
    @provider.define_singleton_method(:key) { raise failure }
    output = nil

    travel_to delivery.due_at + 1.second do
      output = capture_delivery_logs do
        assert_enqueued_jobs(0) { NotificationDelivery.recover! }
      end
      delivery.reload
      assert_equal "retryable", delivery.state
      assert_equal "test-notifications", delivery.provider_key
      assert_equal "service_unavailable", delivery.failure_code
      assert_operator delivery.due_at, :>, Time.current
      retry_at = delivery.due_at
      assert_enqueued_jobs(0) { NotificationDelivery.recover! }
      assert_equal retry_at, delivery.reload.due_at
    end
    assert_includes output, "service_unavailable"
    assert_not_includes output, "secret-token"
    assert_not_includes output, "internal.example.test"
    assert_not_includes delivery.to_json, "secret-token"
    assert_not_includes delivery.to_json, "internal.example.test"

    @provider.define_singleton_method(:key) { "replacement-notifications" }
    travel_to delivery.due_at + 1.second do
      NotificationDelivery.recover!
      perform_enqueued_jobs
    end
    assert_equal "canceled", delivery.reload.state
    assert_equal "test-notifications", delivery.provider_key
    assert_empty @provider.deliveries
  end

  test "a permanent recovery key failure fails due activity without exposing its error" do
    configure
    create_comment(@build, actor: @actor)
    delivery = NotificationDelivery.sole
    failure = NotificationDelivery::Failure.new(code: "authentication_failed", retryable: false)
    failure.define_singleton_method(:message) { "secret-token https://internal.example.test/hooks/private" }
    @provider.define_singleton_method(:key) { raise failure }
    output = nil

    travel_to delivery.due_at + 1.second do
      output = capture_delivery_logs do
        assert_enqueued_jobs(0) { NotificationDelivery.recover! }
      end
    end
    assert_equal "failed", delivery.reload.state
    assert_equal "test-notifications", delivery.provider_key
    assert_equal "authentication_failed", delivery.failure_code
    assert_includes output, "authentication_failed"
    assert_not_includes output, "secret-token"
    assert_not_includes output, "internal.example.test"
    assert_not_includes delivery.to_json, "secret-token"
    assert_not_includes delivery.to_json, "internal.example.test"
    assert_empty @provider.deliveries
  end

  test "repeated transient recovery key failures eventually stop retrying" do
    configure
    create_comment(@build, actor: @actor)
    delivery = NotificationDelivery.sole
    failure = NotificationDelivery::Failure.new(code: "service_unavailable", retryable: true)
    @provider.define_singleton_method(:key) { raise failure }

    NotificationDelivery::MAXIMUM_ATTEMPTS.times do
      travel_to delivery.reload.due_at + 1.second do
        NotificationDelivery.recover!
      end
    end

    assert_equal "failed", delivery.reload.state
    assert_equal "test-notifications", delivery.provider_key
    assert_empty @provider.deliveries
  end

  test "hourly digests bound message size and retain read activity with authenticated Hub links" do
    configure
    travel_to Time.current.beginning_of_hour + 5.minutes
    26.times { create_comment(@build, actor: @actor, body: "Useful feedback " * 30) }
    ids = Notification.ids
    Notification.update_all(read_at: Time.current)
    first_due = NotificationDelivery.minimum(:due_at)
    assert_equal Time.current.beginning_of_hour + 1.hour, first_due
    NotificationDelivery.first.deliver!
    assert_empty @provider.deliveries

    travel_to first_due + 1.second do
      NotificationDelivery.order(:id).each(&:deliver!)
    end
    messages = @provider.deliveries.flat_map { _1.fetch(:messages) }
    assert_equal ids.sort, messages.map { _1.fetch(:id) }.sort
    assert @provider.deliveries.all? { _1.fetch(:messages).length.between?(1, 25) }
    assert_equal 26, NotificationDelivery.where(state: "succeeded").count
    assert_equal 26, Notification.where.not(read_at: nil).count
    messages.each do |message|
      assert_operator message.fetch(:excerpt).length, :<=, 240
      assert_equal Notification.find(message.fetch(:id)).kind, message.fetch(:kind)
      uri = URI(message.fetch(:url))
      assert_equal Rails.configuration.x.hub_origin, "#{uri.scheme}://#{uri.authority}"
      assert_not_includes uri.path, "/shares/"
      assert_equal message.fetch(:id).to_s, Rack::Utils.parse_query(uri.query).fetch("notification")
    end
    assert_equal "#{Rails.configuration.x.hub_origin}/notification_settings",
      @provider.deliveries.first.fetch(:preferences_url)
  end

  test "a digest groups due activity even when other rows have queue claims" do
    configure
    26.times { create_comment(@build, actor: @actor) }
    deliveries = NotificationDelivery.order(:id).to_a
    first = deliveries.first
    NotificationDelivery.where(id: deliveries.drop(1).map(&:id))
      .update_all(enqueue_claim_expires_at: first.due_at + 15.minutes)

    travel_to first.due_at + 1.second do
      first.deliver!
    end

    message_ids = @provider.deliveries.sole.fetch(:messages).map { _1.fetch(:id) }
    assert_equal 25, message_ids.uniq.length
    assert_equal NotificationDelivery.where(state: "succeeded").pluck(:notification_id).sort, message_ids.sort
    assert_equal 1, NotificationDelivery.where(state: "pending").count
  end

  test "a disappeared queued job is recovered from the durable outbox without a new source action" do
    configure
    create_comment(@build, actor: @actor)
    delivery = NotificationDelivery.sole

    travel_to delivery.due_at + 1.second do
      assert_enqueued_jobs(1) { NotificationDelivery.recover! }
      claim_expires_at = delivery.reload.enqueue_claim_expires_at
      assert_operator claim_expires_at, :>, Time.current
      clear_enqueued_jobs
      assert_enqueued_jobs(0) { NotificationDelivery.recover! }
    end
    travel_to delivery.enqueue_claim_expires_at + 1.second do
      stub_github_installation_token
      assert_enqueued_jobs(1) { NotificationDelivery.recover! }
      perform_enqueued_jobs
    end

    assert_equal "succeeded", delivery.reload.state
    assert_equal 1, @provider.deliveries.length
    assert_equal 1, Notification.count
    assert_equal 1, NotificationDelivery.count
  end

  test "a digest cannot include another recipient's activity from the same prototype" do
    configure
    root = create_comment(@build, actor: @recipient)
    root.thread.create_reply!(user: @actor, body: "For the owner")
    root.thread.create_reply!(user: @recipient, body: "For the other reviewer")
    delivery = NotificationDelivery.find_by!(notification: Notification.for_user(@recipient))
    other = NotificationDelivery.where.not(id: delivery.id).sole

    travel_to delivery.due_at + 1.second do
      delivery.deliver!
    end

    assert_equal [ delivery.notification_id ], @provider.deliveries.sole.fetch(:messages).map { _1.fetch(:id) }
    assert_equal "pending", other.reload.state
  end

  test "a live lease prevents a duplicate worker and an expired crash lease can recover" do
    configure
    create_comment(@build, actor: @actor)
    delivery = NotificationDelivery.sole
    delivery.update!(state: "delivering", lease_token: "crashed-worker", attempts: 1, due_at: 1.second.ago)

    travel 1.hour do
      stub_github_installation_token
      NotificationDelivery.recover!
      duplicate = NotificationDelivery.find(delivery.id)
      @provider.on_delivery = -> { duplicate.deliver! }
      delivery.deliver!
    end

    assert_equal 1, @provider.deliveries.length
    assert_equal "succeeded", delivery.reload.state
    assert_equal 2, delivery.attempts
  end

  test "transient provider failures preserve the same notification for retry without persisting raw errors" do
    travel_to Time.current.beginning_of_hour + 5.seconds
    configure
    create_comment(@build, actor: @actor)
    delivery = NotificationDelivery.sole
    failure = NotificationDelivery::Failure.new(code: "service_unavailable", retryable: true)
    failure.define_singleton_method(:message) { "secret-token https://internal.example.test/hooks/private" }
    @provider.failure = failure

    travel_to delivery.due_at + 1.second do
      delivery.deliver!
      assert_equal "retryable", delivery.reload.state
      assert_equal "service_unavailable", delivery.failure_code
      assert_operator delivery.due_at, :>, Time.current
      assert_not_includes delivery.to_json, "secret-token"
      assert_not_includes delivery.to_json, "internal.example.test"
    end
    @provider.failure = nil
    travel_to delivery.due_at + 1.second do
      stub_github_installation_token
      NotificationDelivery.recover!
      perform_enqueued_jobs
    end

    assert_equal "succeeded", delivery.reload.state
    assert_equal [ delivery.notification_id ], @provider.deliveries.sole.fetch(:messages).map { _1.fetch(:id) }
  end

  test "delivery resolves the current login by immutable ID instead of disclosing to a recycled login" do
    configure
    create_comment(@build, actor: @actor)
    stub_profile(login: "renamed-octocat")
    stub_github_permissions([ @payload ], { 2001 => "read" }, login: "renamed-octocat")
    WebMock.reset_executed_requests!
    delivery = NotificationDelivery.sole

    travel_to delivery.due_at + 1.second do
      delivery.deliver!
    end

    assert_equal({ github_id: 1001, login: "renamed-octocat" }, @provider.deliveries.sole.fetch(:recipient))
    assert_requested :get, "#{GITHUB_API_URL}/user/1001"
    assert_requested :get, "#{GITHUB_API_URL}/repos/github/prototype/collaborators/renamed-octocat/permission"
    assert_not_requested :get, "#{GITHUB_API_URL}/repos/github/prototype/collaborators/octocat/permission"
  end

  test "fresh permission loss suppresses delivery even after a cached repository grant" do
    configure
    create_comment(@build, actor: @actor)
    assert @build.prototype.repository.authorization.authorized?(@recipient)
    stub_github_permissions([ @payload ], { 2001 => "none" })
    delivery = NotificationDelivery.sole

    travel_to delivery.due_at + 1.second do
      delivery.deliver!
    end

    assert_empty @provider.deliveries
    assert_equal 1, Notification.count
    assert_not_equal "succeeded", delivery.reload.state
  end

  test "an unrelated repository authorization failure does not block a claimed digest" do
    configure
    create_comment(@build, actor: @actor)
    delivery = NotificationDelivery.sole
    payload = repository_payload(2002, "github/other")
    repository = repositories.create(github_id: 2002, name_with_owner: payload.fetch("full_name"))
    other_build = builds.create_successful(prototype: prototypes.create(repository:, author: @recipient))
    create_comment(other_build, actor: @actor)
    other = NotificationDelivery.order(:id).last
    other.update!(due_at: delivery.due_at + 1.hour)
    stub_github_permissions([ @payload, payload ], { 2001 => "read", 2002 => :failure })
    WebMock.reset_executed_requests!

    travel_to delivery.due_at + 1.second do
      delivery.deliver!
    end

    assert_equal [ delivery.notification_id ], @provider.deliveries.sole.fetch(:messages).map { _1.fetch(:id) }
    assert_equal "succeeded", delivery.reload.state
    assert_equal "pending", other.reload.state
    assert_not_requested :get, "#{GITHUB_API_URL}/repos/github/other/collaborators/octocat/permission"
  end

  test "an immutable profile mismatch and transient authorization failure disclose no activity" do
    configure
    create_comment(@build, actor: @actor)
    delivery = NotificationDelivery.sole
    stub_profile(github_id: 9999)
    travel_to delivery.due_at + 1.second do
      delivery.deliver!
    end
    assert_empty @provider.deliveries

    stub_profile
    create_comment(@build, actor: @actor)
    delivery = NotificationDelivery.order(:id).last
    stub_github_permissions([ @payload ], { 2001 => :failure })
    travel_to delivery.due_at + 1.second do
      delivery.deliver!
    end
    assert_empty @provider.deliveries
    assert_equal "retryable", delivery.reload.state
  end

  test "deleted messages and withdrawn reactions cannot reach a queued digest" do
    configure
    comment = create_comment(@build, actor: @actor)
    own = create_comment(@build, actor: @recipient)
    own.thread.add_reaction!(user: @actor, content: "heart", activity_version: own.activity_version)
    deliveries = NotificationDelivery.all.to_a
    assert_equal 2, deliveries.length
    comment.thread.delete_body!(actor: @actor)
    own.thread.remove_reaction!(user: @actor, content: "heart", activity_version: own.reload.activity_version)

    travel 2.hours do
      NotificationDelivery.recover!
      perform_enqueued_jobs
      deliveries.each { |delivery| delivery.deliver! if NotificationDelivery.exists?(delivery.id) }
    end

    assert_empty @provider.deliveries
  end

  test "a reply is not sent when its root is deleted during digest preparation" do
    configure
    root = create_comment(@build, actor: @recipient)
    root.thread.create_reply!(user: @actor, body: "A private reply")
    delivery = NotificationDelivery.sole
    sendable = delivery.method(:sendable?)
    admit = delivery.method(:admit!)
    recipient = @recipient
    cached_root = nil
    stale_root = false
    delivery.define_singleton_method(:sendable?) do |candidate, **options|
      result = sendable.call(candidate, **options)
      cached_root ||= candidate.notification.review_comment.root
      result
    end
    delivery.define_singleton_method(:admit!) do |*arguments|
      root.thread.delete_body!(actor: recipient)
      stale_root = cached_root.deleted_at.nil?
      admit.call(*arguments)
    end

    travel_to delivery.due_at + 1.second do
      delivery.deliver!
    end

    assert stale_root
    assert_not_nil root.reload.deleted_at
    assert_empty @provider.deliveries
  end

  test "opting out during preparation cancels a digest before admission" do
    configure
    create_comment(@build, actor: @actor)
    delivery = NotificationDelivery.sole
    preference = NotificationPreference.for_identity(delivery.notification.recipient)
    admit = delivery.method(:admit!)
    delivery.define_singleton_method(:admit!) do |*arguments|
      preference.change!(enabled: false)
      admit.call(*arguments)
    end

    travel_to delivery.due_at + 1.second do
      delivery.deliver!
    end

    assert_equal "canceled", delivery.reload.state
    assert_empty @provider.deliveries
  end

  test "opting out during the provider call cancels retries but does not stop the admitted digest" do
    configure
    create_comment(@build, actor: @actor)
    delivery = NotificationDelivery.sole
    preference = NotificationPreference.for_identity(delivery.notification.recipient)
    state_during_call = nil
    @provider.on_delivery = -> {
      preference.change!(enabled: false)
      state_during_call = delivery.reload.state
    }

    travel_to delivery.due_at + 1.second do
      delivery.deliver!
    end

    assert_equal "canceled", state_during_call
    assert_equal "canceled", delivery.reload.state
    assert_equal [ delivery.notification_id ], @provider.deliveries.sole.fetch(:messages).map { _1.fetch(:id) }
    preference.change!(enabled: true)
    travel_to delivery.due_at + 1.second do
      assert_enqueued_jobs(0) { NotificationDelivery.recover! }
    end
    assert_equal 1, @provider.deliveries.length
  end

  test "muting during a failed provider call prevents retries after unmuting" do
    configure
    create_comment(@build, actor: @actor)
    delivery = NotificationDelivery.sole
    identity = delivery.notification.recipient
    prototype = @build.prototype
    state_during_call = nil
    @provider.failure = NotificationDelivery::Failure.new(code: "service_unavailable", retryable: true)
    @provider.on_delivery = -> {
      NotificationMute.set!(recipient: identity, prototype:, muted: true)
      state_during_call = delivery.reload.state
    }

    travel_to delivery.due_at + 1.second do
      delivery.deliver!
    end

    assert_equal "canceled", state_during_call
    assert_equal "canceled", delivery.reload.state
    assert_empty @provider.deliveries
    NotificationMute.set!(recipient: identity, prototype:, muted: false)
    travel_to delivery.due_at + 1.second do
      assert_enqueued_jobs(0) { NotificationDelivery.recover! }
    end
    assert_equal "canceled", delivery.reload.state
  end

  test "personal opt out cancels pending and retryable work but retains Inbox without backfill" do
    configure
    root = create_comment(@build, actor: @actor)
    create_comment(@build, actor: @actor)
    NotificationDelivery.last.update!(state: "retryable")
    ids = NotificationDelivery.ids
    root.thread.create_reply!(user: @recipient, body: "Reply to the other reviewer")
    other = NotificationDelivery.order(:id).last
    preference = NotificationPreference.for_identity(Notification.first.recipient)

    preference.change!(enabled: false)
    assert_equal [ "canceled" ], NotificationDelivery.where(id: ids).distinct.pluck(:state)
    assert_equal "pending", other.reload.state
    create_comment(@build, actor: @actor)
    preference.change!(enabled: true)
    NotificationDelivery.recover!
    assert_equal (ids + [ other.id ]).sort, NotificationDelivery.ids.sort
    create_comment(@build, actor: @actor)
    assert_equal 5, Notification.count
    assert_equal [ other.notification_id, Notification.last.id ].sort,
      NotificationDelivery.where(state: "pending").pluck(:notification_id).sort
  end

  test "prototype mutes cancel only that recipient and prototype and do not replay muted activity" do
    configure
    root = create_comment(@build, actor: @actor)
    identity = Notification.first.recipient
    muted = NotificationDelivery.sole
    muted.update!(state: "retryable")
    root.thread.create_reply!(user: @recipient, body: "The other reviewer still receives activity")
    other_recipient = NotificationDelivery.order(:id).last
    other_build = builds.create_successful \
      prototype: prototypes.create(repository: @build.prototype.repository, author: @recipient, branch_name: "prototype/other")
    create_comment(other_build, actor: @actor)
    other = NotificationDelivery.order(:id).last

    NotificationMute.set!(recipient: identity, prototype: @build.prototype, muted: true)
    assert_equal "canceled", muted.reload.state
    assert_equal "pending", other.reload.state
    assert_equal "pending", other_recipient.reload.state
    create_comment(@build, actor: @actor)
    NotificationMute.set!(recipient: identity, prototype: @build.prototype, muted: false)
    NotificationDelivery.recover!
    assert_equal 3, NotificationDelivery.count
    create_comment(@build, actor: @actor)
    assert_equal 4, NotificationDelivery.count
    assert_equal 5, Notification.count
  end

  private

  def capture_delivery_logs
    output = StringIO.new
    previous_logger = Rails.logger
    Rails.logger = Logger.new(output)
    yield
    output.string
  ensure
    Rails.logger = previous_logger
  end

  def configure
    @provider = RecordingProvider.new
    NotificationDelivery.provider = @provider
    github_app_configurations.create_installed
    @recipient = users.create
    @actor = users.create(github_id: 1002, login: "mona")
    @build = builds.create_successful(prototype: prototypes.create(author: @recipient))
    @payload = repository_payload(2001, "github/prototype")
    stub_github_installation_token
    stub_profile
    stub_github_permissions([ @payload ], { 2001 => "read" })
  end

  def stub_profile(github_id: 1001, login: "octocat")
    stub_request(:get, "#{GITHUB_API_URL}/user/1001")
      .to_return(status: 200, body: JSON.generate(id: github_id, login:, avatar_url: nil),
        headers: { "Content-Type" => "application/json" })
  end

  def create_comment(build, actor:, body: "Useful feedback")
    ReviewComment.create_with_mentions! \
      prototype: build.prototype, build:, user: actor, body:,
      anchor: {
        "schemaVersion" => 1, "kind" => "element",
        "route" => { "pathname" => "/", "search" => "", "hash" => "" },
        "selector" => "#save", "accessibleName" => "Save", "tagName" => "button", "selectedText" => "",
        "rect" => { "x" => 20, "y" => 30, "width" => 100, "height" => 32 },
        "viewport" => { "width" => 1280, "height" => 720, "scrollX" => 0, "scrollY" => 0 },
        "elementOffset" => { "x" => 0.5, "y" => 0.5 }
      }
  end
end

class NotificationDeliveryConcurrencyTest < ActiveSupport::TestCase
  include ActiveJob::TestHelper
  self.use_transactional_tests = false

  setup do
    @provider = NotificationDeliveryTest::RecordingProvider.new
    NotificationDelivery.provider = @provider
    @configuration = github_app_configurations.create_installed
    @recipient = users.create(github_id: 8101, login: "delivery-owner")
    @actor = users.create(github_id: 8102, login: "delivery-reviewer")
    @repository = repositories.create(github_id: 8201, name_with_owner: "github/delivery-race")
    @prototype = prototypes.create(repository: @repository, author: @recipient)
    @build = builds.create_successful(prototype: @prototype)
    stub_github_installation_token
    stub_request(:get, "#{GITHUB_API_URL}/user/8101")
      .to_return(status: 200, body: JSON.generate(id: 8101, login: "delivery-owner", avatar_url: nil),
        headers: { "Content-Type" => "application/json" })
    stub_github_permissions([ repository_payload(8201, "github/delivery-race") ],
      { 8201 => "read" }, github_id: 8101, login: "delivery-owner")
    @comment = ReviewComment.create_with_mentions! \
      prototype: @prototype, build: @build, user: @actor, body: "Feedback",
      anchor: {
        "schemaVersion" => 1, "kind" => "element",
        "route" => { "pathname" => "/", "search" => "", "hash" => "" },
        "selector" => "#save", "accessibleName" => "Save", "tagName" => "button", "selectedText" => "",
        "rect" => { "x" => 20, "y" => 30, "width" => 100, "height" => 32 },
        "viewport" => { "width" => 1280, "height" => 720, "scrollX" => 0, "scrollY" => 0 },
        "elementOffset" => { "x" => 0.5, "y" => 0.5 }
      }
    @delivery = NotificationDelivery.joins(notification: :review_comment)
      .find_by!(review_comments: { id: @comment.id })
    @delivery.update!(due_at: 1.second.ago)
    @identity = @delivery.notification.recipient
    @preference = NotificationPreference.for_identity(@identity)
  end

  teardown do
    NotificationDelivery.provider = nil
    Notification.where(recipient: @identity).destroy_all if @identity
    NotificationPreference.where(recipient: @identity).delete_all if @identity
    ReviewThreadRead.where(root: @comment).delete_all if @comment
    ReviewComment.where(id: @comment.id).delete_all if @comment
    Analytics::Event.where(repository: @repository).delete_all if @repository
    @prototype&.update_column(:current_build_id, nil)
    Build.where(prototype: @prototype).delete_all if @prototype
    Prototype.where(id: @prototype.id).delete_all if @prototype
    Repository.where(id: @repository.id).delete_all if @repository
    GithubIdentity.where(id: @identity.id).delete_all if @identity
    User.where(id: [ @recipient&.id, @actor&.id ].compact).delete_all
    if @configuration
      SecurityAuditEvent.where(action: "github_app_setup.exchange")
        .where("json_extract(context, '$.github_app_configuration_id') = ?", @configuration.id).delete_all
    end
    GithubAppConfiguration.where(id: @configuration.id).delete_all if @configuration
  end

  test "admission holds a SQLite write boundary but releases it before the provider call" do
    entered = Queue.new
    release_admission = Queue.new
    writer_started = Queue.new
    writer_finished = Queue.new
    provider_entered = Queue.new
    release_provider = Queue.new
    check_sendable = @delivery.method(:sendable?)
    @delivery.define_singleton_method(:sendable?) do |candidate, **options|
      if ApplicationRecord.connection.transaction_open?
        entered << true
        Timeout.timeout(10) { release_admission.pop }
      end
      check_sendable.call(candidate, **options)
    end
    @provider.on_delivery = -> {
      provider_entered << ApplicationRecord.connection.transaction_open?
      Timeout.timeout(10) { release_provider.pop }
    }

    worker = Thread.new do
      ApplicationRecord.connection_pool.with_connection { @delivery.deliver! }
    end
    Timeout.timeout(10) { entered.pop }
    writer = Thread.new do
      ApplicationRecord.connection_pool.with_connection do
        writer_started << true
        NotificationPreference.find(@preference.id).change!(enabled: false)
        writer_finished << true
      end
    end
    Timeout.timeout(10) { writer_started.pop }
    assert_raises(Timeout::Error) { Timeout.timeout(0.1) { writer_finished.pop } }
    release_admission << true
    assert_not Timeout.timeout(10) { provider_entered.pop }
    assert Timeout.timeout(10) { writer_finished.pop }
    assert_equal "canceled", @delivery.reload.state
    release_provider << true
    Timeout.timeout(10) { worker.value }
    Timeout.timeout(10) { writer.value }

    assert_equal "canceled", @delivery.reload.state
    assert_equal [ @delivery.notification_id ], @provider.deliveries.sole.fetch(:messages).map { _1.fetch(:id) }
  ensure
    release_admission << true if release_admission
    release_provider << true if release_provider
    [ worker, writer ].compact.each { _1.join(10) }
  end
end
